/**
 * @fileoverview Test daemon startup composition. First run use real defaults
 * (random token, in-memory store) and drive loop through thin client; assert
 * startEnforcement stand working daemon end to end and skip edit to ignored
 * path. Second run inject seams and assert token file written. Cover
 * `pawdStart.ts` to 100%.
 *
 * @module @paw/cli/test/e2e/pawdStart.integration
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '@paw/adapters';
import type { LogEntry } from '@paw/core';
import { socketPath, tokenPath } from '@paw/daemon';
import type { SocketServerHandle } from '@paw/daemon';
import { startEnforcement } from '../../src/application/pawdStart.js';
import { runHook } from '../../src/application/hook.js';

const NO_BAD = `export const gate = {
  id: 'no-bad', name: 'No BADCODE', port: 'code-quality', severity: 'critical', appliesTo: ['.ts'],
  async check(ctx) {
    const findings = [];
    for (const file of await ctx.targetFiles(['.ts'])) {
      if ((await ctx.readFile(file)).includes('BADCODE')) findings.push({ file, rule: 'no-bad', message: 'BADCODE forbidden' });
    }
    return { gate: 'no-bad', passed: findings.length === 0, severity: 'critical', findings, stats: { filesChecked: 1, findingsCount: findings.length, durationMs: 0 } };
  },
};
`;

const MISSING_TEST = `export const gate = {
  id: 'missing-test', name: 'Missing test', port: 'code-quality', severity: 'warning', appliesTo: ['.ts'],
  related: (file) => (file.startsWith('tests/') ? [file.replace(/^tests\\//, 'src/').replace(/\\.test\\.ts$/, '.ts')] : []),
  async check(ctx) {
    const findings = [];
    for (const file of await ctx.targetFiles(['.ts'])) {
      const test = file.replace(/^src\\//, 'tests/').replace(/\\.ts$/, '.test.ts');
      if (file.startsWith('src/') && !(await ctx.readFile(test).then(() => true, () => false))) findings.push({ file, rule: 'missing-test', message: 'no test' });
    }
    return { gate: 'missing-test', passed: findings.length === 0, severity: 'warning', findings, stats: { filesChecked: 1, findingsCount: findings.length, durationMs: 0 } };
  },
};
`;

/** Build project root with gate and sources. */
function project(prefix: string): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  mkdirSync(path.join(root, '.paw', 'gates'), { recursive: true });
  mkdirSync(path.join(root, 'src'), { recursive: true });
  writeFileSync(path.join(root, '.paw', 'gates', 'no-bad.gate.mjs'), NO_BAD);
  writeFileSync(
    path.join(root, 'src', 'x.ts'),
    'export const x = 1; // BADCODE\n',
  );
  writeFileSync(path.join(root, 'src', 'other.ts'), 'export const y = 2;\n');
  return root;
}

/**
 * Put a stand-in npm tool into a project.
 *
 * @param {string} root - Project root.
 * @param {string} name - Package name.
 * @param {string} bin - Command the package ships.
 * @param {string} script - Body of the command.
 */
function npmTool(root: string, name: string, bin: string, script: string): void {
  const home = path.join(root, 'node_modules', name);
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, 'package.json'), JSON.stringify({ name, bin: { [bin]: 'cli.js' } }));
  writeFileSync(path.join(home, 'cli.js'), script);
}

/**
 * Write a critical tool gate for `.ts` files whose id is also its command.
 *
 * @param {string} root - Project root.
 * @param {{ id: string; package?: string; args: string; output: string; detached?: boolean }} gate - Gate fields; `args` is source text, `package` defaults to the id.
 */
function toolGate(
  root: string,
  gate: { id: string; package?: string; args: string; output: string; detached?: boolean },
): void {
  writeFileSync(
    path.join(root, '.paw', 'gates', `${gate.id}.gate.mjs`),
    `export const gate = {
  id: '${gate.id}', name: '${gate.id}', port: 'code-quality', severity: 'critical', appliesTo: ['.ts'],
  detached: ${gate.detached ?? false},
  tool: { package: '${gate.package ?? gate.id}', bin: '${gate.id}', args: ${gate.args}, output: '${gate.output}' },
};
`,
  );
}

const endpointOf = (root: string) =>
  socketPath(root, {
    platform: process.platform,
    xdgRuntimeDir: undefined,
    tmpdir: root,
  });

/** Run thin client once against root's daemon and return parsed output. */
async function hook(
  root: string,
  event: string,
  file: string,
  session = 'S',
  reason = 'user_exit',
): Promise<Record<string, unknown>> {
  const out: string[] = [];
  await runHook({
    host: 'copilot',
    event,
    socketPath: endpointOf(root),
    tokenPath: tokenPath(path.join(root, '.paw')),
    io: {
      readStdin: async () =>
        JSON.stringify({
          session_id: session,
          toolName: 'edit',
          toolInput: { filePath: file },
          reason,
        }),
      writeStdout: (t) => out.push(t),
    },
  });
  return JSON.parse(out[0]) as Record<string, unknown>;
}

let live: string;
let liveHandle: SocketServerHandle;

beforeAll(async () => {
  live = project('paw-start-');
  liveHandle = await startEnforcement(live);
});

afterAll(async () => {
  await liveHandle.close();
  rmSync(live, { recursive: true, force: true });
});

describe('startEnforcement', () => {
  it('stands a working daemon with real defaults and skips ignored paths', async () => {
    expect(await hook(live, 'tool.post', 'src/x.ts')).toMatchObject({
      decision: 'block',
    });
    expect(
      (
        (await hook(live, 'tool.pre', 'src/other.ts'))
          .hookSpecificOutput as Record<string, unknown>
      ).permissionDecision,
    ).toBe('deny');
    expect(await hook(live, 'tool.post', '.paw/config.json')).toEqual({
      continue: true,
    });
  });

  it('protects the paths the config lists, and keeps them while the config is broken', async () => {
    const root = project('paw-start-protected-');
    const config = path.join(root, '.paw', 'config.json');
    const logged: LogEntry[] = [];
    const handle = await startEnforcement(root, { log: { append: (entry) => logged.push(entry) } });
    const denied = async (): Promise<boolean> =>
      'hookSpecificOutput' in (await hook(root, 'tool.pre', '.paw/gates/no-bad.gate.mjs'));
    try {
      expect(await denied()).toBe(false);
      writeFileSync(config, JSON.stringify({ protectedPaths: ['.paw/gates/**'] }));
      expect(await denied()).toBe(true);
      expect(await hook(root, 'tool.pre', 'src/other.ts')).toEqual({ continue: true });
      expect(logged).toEqual([]);
      writeFileSync(config, '{');
      expect(await denied()).toBe(true);
      expect(logged.at(-1)?.message).toContain('protected paths unchanged');
      writeFileSync(config, JSON.stringify({ protectedPaths: ['.paw/gates/**', '!x'] }));
      expect(await denied()).toBe(true);
      expect(logged.at(-1)?.message).toContain('["!x"]');
      writeFileSync(config, '{}');
      expect(await denied()).toBe(false);
    } finally {
      await handle.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('records a secret in an ignored file, and it keeps blocking', async () => {
    const root = project('paw-start-secrets-');
    writeFileSync(
      path.join(root, '.paw', 'gates', 'secrets.gate.mjs'),
      NO_BAD.replaceAll("'no-bad'", "'secrets'"),
    );
    writeFileSync(path.join(root, '.pawignore'), 'src/x.ts\n');
    const handle = await startEnforcement(root);
    try {
      expect(await hook(root, 'tool.post', 'src/x.ts')).toMatchObject({ decision: 'block' });
      expect(await hook(root, 'tool.pre', 'src/other.ts')).toHaveProperty('hookSpecificOutput');
      writeFileSync(path.join(root, 'src', 'x.ts'), '/* paw:gate:secrets ignore */\n// BADCODE\n');
      expect(await hook(root, 'tool.pre', 'src/other.ts')).toEqual({ continue: true });
    } finally {
      await handle.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('carries a violation into the next session only with escalateViolations on', async () => {
    const root = project('paw-start-escalate-');
    const logged: LogEntry[] = [];
    const handle = await startEnforcement(root, { log: { append: (entry) => logged.push(entry) } });
    const config = (text: string): void =>
      writeFileSync(path.join(root, '.paw', 'config.json'), text);
    const src = path.join(root, 'src', 'x.ts');
    const denied = { hookSpecificOutput: { permissionDecision: 'deny' } };
    try {
      expect(await hook(root, 'tool.post', 'src/x.ts', 'A')).toMatchObject({ decision: 'block' });
      await hook(root, 'session.end', '', 'A');
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'B')).toEqual({ continue: true });

      config('{ "escalateViolations": "yes" }');
      await hook(root, 'session.end', '', 'A');
      config('{ not json');
      await hook(root, 'session.end', '', 'A');
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'B')).toEqual({ continue: true });
      expect(logged.map((entry) => entry.message)).toEqual([
        'escalation off: escalateViolations must be true or false in .paw/config.json',
        expect.stringContaining('escalation off: .paw/config.json did not read'),
        expect.stringContaining('protected paths unchanged'),
      ]);

      config('{ "escalateViolations": true }');
      await hook(root, 'session.end', '', 'A', 'complete');
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'B')).toEqual({ continue: true });
      await hook(root, 'session.end', '', 'A');
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'B')).toMatchObject(denied);

      config('{ "escalateViolations": false }');
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'B')).toEqual({ continue: true });
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'A')).toMatchObject(denied);
      config('{ "escalateViolations": true }');
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'B')).toMatchObject(denied);
      expect(await hook(root, 'tool.pre', 'src/x.ts', 'B')).toEqual({ continue: true });
      expect(await hook(root, 'tool.post', 'src/x.ts', 'B')).toMatchObject({ decision: 'block' });
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'C')).toMatchObject(denied);

      writeFileSync(src, 'export const x = 1;\n');
      expect(await hook(root, 'tool.post', 'src/x.ts', 'B')).toEqual({ continue: true });
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'C')).toEqual({ continue: true });

      writeFileSync(src, 'BADCODE\n');
      await hook(root, 'tool.post', 'src/x.ts', 'C');
      await hook(root, 'session.end', '', 'C');
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'D')).toMatchObject(denied);
      rmSync(src);
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'D')).toEqual({ continue: true });
    } finally {
      await handle.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('honours a .pawignore edit and gate directives without a restart', async () => {
    const root = project('paw-start-ignore-');
    const handle = await startEnforcement(root);
    try {
      const src = path.join(root, 'src', 'x.ts');
      expect(await hook(root, 'tool.post', 'src/x.ts')).toMatchObject({ decision: 'block' });
      writeFileSync(path.join(root, '.pawignore'), 'src/x.ts\n');
      expect(await hook(root, 'tool.pre', 'src/other.ts')).toEqual({ continue: true });
      expect(await hook(root, 'tool.post', 'src/x.ts')).toEqual({ continue: true });

      rmSync(path.join(root, '.pawignore'));
      expect(await hook(root, 'tool.post', 'src/x.ts')).toMatchObject({ decision: 'block' });
      writeFileSync(src, '/* paw:gate:no-bad ignore */\nexport const x = 1; // BADCODE\n');
      expect(await hook(root, 'tool.post', 'src/x.ts')).toEqual({ continue: true });
      expect(await hook(root, 'tool.pre', 'src/other.ts')).toEqual({ continue: true });
    } finally {
      await handle.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('blocks on an ESLint error through a tool gate, nudges on its warning, and clears both', async () => {
    const root = project('paw-start-lint-');
    npmTool(
      root,
      'eslint',
      'eslint',
      `const { readFileSync } = require('node:fs');
       const { resolve } = require('node:path');
       const found = [['debugger', 'no-debugger', 2], ['console', 'no-console', 1]];
       console.log(JSON.stringify(process.argv.slice(2).map((file) => ({
         filePath: resolve(file),
         messages: found
           .filter(([word]) => readFileSync(file, 'utf8').includes(word))
           .map(([word, ruleId, severity]) => ({ ruleId, severity, line: 1, message: 'no ' + word })),
       }))));`,
    );
    toolGate(root, { id: 'eslint', args: '(files) => files', output: 'eslint' });
    writeFileSync(path.join(root, 'src', 'x.ts'), 'export const x = 1;\n');
    const other = path.join(root, 'src', 'other.ts');
    writeFileSync(other, 'debugger; console.log(1);\n');

    const store = createMemoryStore();
    const handle = await startEnforcement(root, { makeStore: () => store });
    try {
      expect(await hook(root, 'tool.post', 'src/other.ts')).toMatchObject({ decision: 'block' });
      expect((await store.outstanding()).map((row) => [row.rule, row.indirectFix])).toEqual([
        ['eslint/no-debugger', false],
        ['eslint/no-console', true],
      ]);
      expect(JSON.stringify(await hook(root, 'tool.pre', 'src/x.ts'))).toContain('deny');

      writeFileSync(other, 'console.log(1);\n');
      expect(await hook(root, 'tool.post', 'src/other.ts')).toEqual({ continue: true });
      const nudge = JSON.stringify(await hook(root, 'tool.pre', 'src/x.ts'));
      expect(nudge).toContain('no console (line 1)');
      expect(nudge).not.toContain('deny');

      writeFileSync(other, 'export const y = 2;\n');
      await hook(root, 'tool.post', 'src/other.ts');
      expect(await store.outstanding()).toEqual([]);
    } finally {
      await handle.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('records a detached gate behind the hook and clears it when another file fixes it', async () => {
    const root = project('paw-start-late-');
    npmTool(
      root,
      'typescript',
      'tsc',
      `const { readFileSync } = require('node:fs');
       if (!readFileSync('src/x.ts', 'utf8').includes('export const z')) {
         console.log('src/other.ts(1,10): error TS2305: no exported member z.');
         process.exitCode = 2;
       }`,
    );
    toolGate(root, { id: 'tsc', package: 'typescript', args: '() => []', output: 'tsc', detached: true });
    const store = createMemoryStore();
    const handle = await startEnforcement(root, { makeStore: () => store });
    try {
      writeFileSync(path.join(root, 'src', 'other.ts'), "import { z } from './x';\n");
      expect(await hook(root, 'tool.post', 'src/other.ts')).toEqual({ continue: true });
      await vi.waitFor(async () =>
        expect(await store.unresolvedFor(null)).toEqual([
          expect.objectContaining({
            filePath: 'src/other.ts',
            rule: 'tsc/TS2305',
            message: 'no exported member z. (line 1)',
            indirectFix: true,
          }),
        ]),
      { timeout: 10_000 });

      writeFileSync(path.join(root, 'src', 'x.ts'), 'export const z = 1;\n');
      await hook(root, 'tool.post', 'src/x.ts');
      await vi.waitFor(async () => expect(await store.outstanding()).toEqual([]), {
        timeout: 10_000,
      });
    } finally {
      await handle.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('clears a nudge on a source when another session writes its test, and charges that session nothing', async () => {
    const root = project('paw-start-related-');
    writeFileSync(path.join(root, '.paw', 'gates', 'missing-test.gate.mjs'), MISSING_TEST);
    mkdirSync(path.join(root, 'tests'), { recursive: true });
    const store = createMemoryStore();
    const handle = await startEnforcement(root, { makeStore: () => store });
    const rules = async (session: string) =>
      (await store.unresolvedFor(session)).map(({ filePath, rule }) => `${filePath} ${rule}`).sort();
    try {
      expect(await hook(root, 'tool.post', 'src/x.ts', 'A')).toMatchObject({ decision: 'block' });
      expect(await rules('A')).toEqual(['src/x.ts missing-test', 'src/x.ts no-bad']);
      expect(await rules('B')).toEqual([]);

      writeFileSync(path.join(root, 'tests', 'x.test.ts'), 'export {};\n');
      expect(await hook(root, 'tool.post', 'tests/x.test.ts', 'B')).toEqual({ continue: true });
      expect(await rules('A')).toEqual(['src/x.ts no-bad']);
      expect(await rules('B')).toEqual([]);
      expect(await hook(root, 'tool.pre', 'src/other.ts', 'B')).toEqual({ continue: true });
    } finally {
      await handle.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('logs a refused threshold, and a detached gate that did not run', async () => {
    const root = project('paw-start-log-');
    toolGate(root, { id: 'tsc', package: 'typescript', args: '() => []', output: 'tsc', detached: true });
    writeFileSync(path.join(root, '.paw', 'config.json'), '{"blockOn":"all"}');
    const entries: LogEntry[] = [];
    const handle = await startEnforcement(root, {
      makeStore: createMemoryStore,
      log: { append: (entry) => entries.push(entry) },
    });
    try {
      expect(await hook(root, 'tool.post', 'src/other.ts')).toEqual({ continue: true });
      await vi.waitFor(() =>
        expect(entries.map((entry) => entry.message)).toEqual(
          expect.arrayContaining([
            'gates block on critical: Error: blockOn must be "critical" or "warning" in .paw/config.json',
            expect.stringMatching(/^gate tsc did not run: ENOENT/),
          ]),
        ),
      );
    } finally {
      await handle.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('writes the token from the injected seam', async () => {
    const root = project('paw-start2-');
    const handle = await startEnforcement(root, {
      randomToken: () => 'FIXED-TOKEN',
      makeStore: createMemoryStore,
    });
    try {
      expect(readFileSync(tokenPath(path.join(root, '.paw')), 'utf8')).toBe(
        'FIXED-TOKEN',
      );
      expect(await hook(root, 'tool.pre', 'src/other.ts')).toEqual({
        continue: true,
      });
    } finally {
      await handle.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
