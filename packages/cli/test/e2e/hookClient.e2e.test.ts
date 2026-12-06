/**
 * PAW Hook Client End-To-End Tests
 *
 * @fileoverview Run `bin/paw.mjs hook` as a host does, against a pawd that serves
 * a temp repo: both hosts, the root Claude Code names, and a refused command.
 * Pin that the client and everything it imports is plain JavaScript.
 *
 * @module @paw/cli/test/e2e/hookClient
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SocketServerHandle } from '@paw/daemon';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startEnforcement } from '../../src/application/pawdStart.js';
import { INSTALL_ID } from '../../src/infrastructure/install.js';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BIN = join(CLI, '..', '..', 'bin', 'paw.mjs');

let root = '';
let pawd: SocketServerHandle;

const run = (
  words: string[],
  payload: unknown,
  cwd = root,
  env: Record<string, string> = {},
): Promise<{ code: number; stdout: string; stderr: string }> =>
  new Promise((resolve) => {
    const { CLAUDE_PROJECT_DIR: _project, ...inherited } = process.env;
    const child = execFile(
      process.execPath,
      [BIN, 'hook', ...words],
      { cwd, env: { ...inherited, ...env } },
      (err, stdout, stderr) => resolve({ code: err ? 1 : 0, stdout, stderr }),
    );
    child.stdin?.end(JSON.stringify(payload));
  });

const edit = (file_path: string) => ({
  session_id: 's',
  hook_event_name: 'PreToolUse',
  tool_name: 'Edit',
  tool_input: { file_path },
});

beforeAll(async () => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'paw-client-')));
  mkdirSync(join(root, '.paw'));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, '.paw', 'config.json'), '{"protectedPaths":["locked"]}');
  pawd = await startEnforcement(root, { code: () => ({ install: INSTALL_ID, current: true }) });
});

afterAll(async () => {
  await pawd.close();
  rmSync(root, { recursive: true, force: true });
});

describe('paw hook', () => {
  it('bridges both hosts and allows what pawd allows', async () => {
    for (const [host, allow] of [['copilot', { continue: true }], ['claude', {}]] as const) {
      const denied = await run([`--${host}`, 'tool.pre'], edit('locked'));
      expect(denied.stdout).toContain('"permissionDecision":"deny"');
      const allowed = await run([`--${host}`, 'tool.pre'], edit('src/a.ts'));
      expect(allowed).toEqual({ code: 0, stdout: JSON.stringify(allow), stderr: '' });
    }
  });

  it('serves the project Claude Code names from any directory', async () => {
    const out = await run(['--claude', 'tool.pre'], edit('locked'), join(root, 'src'), {
      CLAUDE_PROJECT_DIR: root,
    });
    expect(out.stdout).toContain('"permissionDecision":"deny"');
  });

  it('fails open without a host', async () => {
    const out = await run([], {});
    expect(out).toMatchObject({ code: 0, stdout: '{"continue":true}' });
    expect(out.stderr).toContain('paw hook needs a host and event');
  });

  it('imports plain JavaScript only', () => {
    const seen = new Set<string>();
    const visit = (file: string): void => {
      if (seen.has(file)) {
        return;
      }
      seen.add(file);
      const imports = readFileSync(file, 'utf8').matchAll(/^(?:import|export|\}) .*from '([^']+)';/gm);
      for (const [, name] of imports) {
        if (!isBuiltin(name)) {
          visit(realpathSync.native(createRequire(file).resolve(name)));
        }
      }
    };
    visit(join(CLI, 'src', 'infrastructure', 'commands', 'hookCommand.js'));
    expect([...seen].map((file) => file.split(/[\\/]/).at(-1)).sort()).toEqual([
      'endpoint.js',
      'hook.js',
      'hookCommand.js',
      'install.js',
      'rpcClient.js',
      'rpcWire.js',
    ]);
  });
});
