/**
 * PAW Tool Gate Tests
 *
 * @fileoverview Run tool gates against stand-in npm packages and `node` from
 * PATH: entry lookup, located findings, scoping, and every way a tool fails.
 *
 * @module @paw/adapters/test/gate/toolGate
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { GateResult, GateTool } from '@paw/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGateCache, createNodeGateRunner } from '../../src/index.js';
import { runnableToolGate } from '../../src/gate/toolGate.js';

let root: string;

/**
 * Put a stand-in npm package into the project.
 *
 * @param {string} name - Package name.
 * @param {unknown} bin - `bin` field of its manifest.
 * @param {string} script - Body of its `cli.js`.
 */
function npmPackage(name: string, bin: unknown, script: string): void {
  const home = path.join(root, 'node_modules', name);
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, 'package.json'), JSON.stringify({ name, bin }));
  writeFileSync(path.join(home, 'cli.js'), script);
}

/**
 * Run a tool gate on files of the project.
 *
 * @param {Partial<GateTool>} tool - Tool fields to override.
 * @param {string[]} [files] - Target files.
 * @param {number} [timeoutMs] - Time limit.
 * @returns {Promise<GateResult>} The result.
 */
function run(tool: Partial<GateTool>, files = ['src/a.ts'], timeoutMs = 10_000): Promise<GateResult> {
  const gate = runnableToolGate(
    {
      id: 'lint',
      name: 'Lint',
      port: 'code-quality',
      severity: 'critical',
      appliesTo: ['.ts'],
      tool: { bin: 'node', args: () => ['-e', ''], output: 'tsc', ...tool },
    },
    timeoutMs,
  );
  return gate.check({
    rootDir: root,
    mode: 'changed-only',
    changedFiles: new Set(files),
    staged: false,
    targetFiles: async () => files,
    readFile: async () => '',
    git: () => '',
  });
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'paw-tool-'));
  mkdirSync(path.join(root, 'src'));
  mkdirSync(path.join(root, '.paw', 'gates'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'a.ts'), 'debugger;\n');
  npmPackage(
    'eslint',
    { eslint: './cli.js' },
    `const path = require('node:path');
     const files = process.argv.slice(2);
     console.log(JSON.stringify(files.map((file) => ({
       filePath: path.resolve(file),
       messages: [{ ruleId: 'no-debugger', severity: 2, line: 1, message: 'no' }],
     }))));
     process.exitCode = 1;`,
  );
  npmPackage('single', 'cli.js', `console.log('src/a.ts(1,1): error TS1: one');`);
  writeFileSync(
    path.join(root, '.paw', 'gates', 'eslint.gate.mjs'),
    `export const gate = {
  id: 'eslint', name: 'ESLint', port: 'code-quality', severity: 'critical', appliesTo: ['.ts'],
  tool: { package: 'eslint', bin: 'eslint', args: (files) => files, output: 'eslint' },
};
`,
  );
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('runnableToolGate', () => {
  it('runs a command from PATH, or the entry a package names in either form', async () => {
    const script = `console.log('src/a.ts(2,1): error TS2: two')`;
    const fromPath = await run({ args: () => ['-e', script] });
    expect(fromPath).toMatchObject({
      gate: 'lint',
      passed: false,
      severity: 'critical',
      findings: [{ file: 'src/a.ts', line: 2, rule: 'tsc/TS2', message: 'two' }],
      stats: { filesChecked: 1, findingsCount: 1 },
    });
    const fromPackage = await run({ package: 'single', bin: 'single', args: () => [] });
    expect(fromPackage.findings).toEqual([
      { file: 'src/a.ts', line: 1, rule: 'tsc/TS1', message: 'one' },
    ]);
  });

  it('drops findings on files it was not given', async () => {
    const script = `console.log('./src/a.ts(1,1): error TS1: a\\nsrc/b.ts(1,1): error TS1: b')`;
    const { findings } = await run({ args: () => ['-e', script] });
    expect(findings.map((found) => found.file)).toEqual(['src/a.ts']);
  });

  it('passes without starting the tool when no file applies', async () => {
    expect(await run({ bin: 'no-such-command' }, [])).toMatchObject({ passed: true, findings: [] });
  });

  it('throws when the package is missing or has no such command', async () => {
    await expect(run({ package: 'absent', bin: 'absent' })).rejects.toThrow('ENOENT');
    await expect(run({ package: 'eslint', bin: 'other' })).rejects.toThrow(
      'package eslint ships no command "other"',
    );
    npmPackage('library', undefined, '');
    await expect(run({ package: 'library', bin: 'library' })).rejects.toThrow(
      'package library ships no command "library"',
    );
  });

  it('throws when the tool fails without a finding, with what it said', async () => {
    await expect(
      run({ args: () => ['-e', `console.error('bad config'); process.exitCode = 2`] }),
    ).rejects.toThrow('node exited with 2: bad config');
    await expect(
      run({ args: () => ['-e', `console.log('error TS5057: no project'); process.exitCode = 1`] }),
    ).rejects.toThrow('node exited with 1: error TS5057: no project');
  });

  it('throws when the output does not parse, and when the tool is too slow', async () => {
    await expect(
      run({ args: () => ['-e', `console.log('oops')`], output: 'eslint' }),
    ).rejects.toThrow('node exited with 0: oops (SyntaxError');
    await expect(
      run({ args: () => ['-e', 'setTimeout(() => {}, 20000)'] }, ['src/a.ts'], 100),
    ).rejects.toThrow('timed out after 100ms');
  });
});

describe('tool gates in the runners', () => {
  it('loads a tool gate cold and warm', async () => {
    const found = [{ file: 'src/a.ts', line: 1, rule: 'eslint/no-debugger', message: 'no' }];
    for (const runner of [createNodeGateRunner(root), createGateCache(root, () => undefined)]) {
      const report = await runner.runForFiles(['src/a.ts']);
      expect(report).toMatchObject({ overall: 'FAIL', gates: [{ gate: 'eslint', findings: found }] });
    }
  });
});
