/**
 * @fileoverview Unit test warm gate cache. Pin behavior. First run import and gate. Unchanged second run reuse cached gate. Edited gate (different size) re-import, use new verdict. Removed gate drop. Invalid module skip. Absent gates dir clear cache. Invalidation key on file size. Deterministic, no care same-millisecond mtimes.
 *
 * @module @paw/adapters/test/gate/gateCache
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGateCache, createNodeGateRunner } from '../../src/index.js';

/** Gate flag any line hold `marker`. */
const gateFlagging = (marker: string) => `export const gate = {
  id: 'flag', name: 'Flag ${marker}', port: 'code-quality', severity: 'critical', appliesTo: ['.ts'],
  async check(ctx) {
    const findings = [];
    for (const file of await ctx.targetFiles(['.ts'])) {
      if ((await ctx.readFile(file)).includes('${marker}')) findings.push({ file, rule: 'flag', message: '${marker} present' });
    }
    return { gate: 'flag', passed: findings.length === 0, severity: 'critical', findings, stats: { filesChecked: 1, findingsCount: findings.length, durationMs: 0 } };
  },
};
`;

const SECOND = `export const gate = {
  id: 'second', name: 'Second', port: 'custom', severity: 'warning', appliesTo: ['.ts'],
  async check() { return { gate: 'second', passed: true, severity: 'warning', findings: [], stats: { filesChecked: 0, findingsCount: 0, durationMs: 0 } }; },
};
`;

const NOT_A_GATE = `export const notGate = {};\n`;

let root: string;
let gatesDir: string;

const gateFile = (name: string, body: string): void => writeFileSync(path.join(gatesDir, name), body);

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'paw-gcache-'));
  gatesDir = path.join(root, '.paw', 'gates');
  mkdirSync(gatesDir, { recursive: true });
  mkdirSync(path.join(root, 'src'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'x.ts'), 'export const x = 1; // BADCODE\n');
  gateFile('flag.gate.mjs', gateFlagging('BADCODE'));
  gateFile('second.gate.mjs', SECOND);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('createGateCache blockOn', () => {
  it('reads the threshold per run, and falls back to critical on a refused value', async () => {
    const reasons: string[] = [];
    const runner = createGateCache(root, (reason) => reasons.push(reason));
    const config = path.join(root, '.paw', 'config.json');
    expect((await runner.runForFiles(['src/x.ts'])).blockOn).toBe('critical');
    writeFileSync(config, '{"blockOn":"warning"}');
    expect((await runner.runForFiles(['src/x.ts'])).blockOn).toBe('warning');
    expect(reasons).toEqual([]);
    writeFileSync(config, '{"blockOn":"all"}');
    expect((await runner.runForFiles(['src/x.ts'])).blockOn).toBe('critical');
    expect(reasons).toEqual([
      'gates block on critical: Error: blockOn must be "critical" or "warning" in .paw/config.json',
    ]);
    rmSync(config);
  });
});

describe('createGateCache detached gates', () => {
  it('keeps a detached gate out of the hook run and runs it on its own', async () => {
    const tool = `tool: { bin: 'node', args: () => ['-e', "console.log('src/x.ts(1,1): error TS1: one')"], output: 'tsc' }`;
    const late = `export const gate = {
  id: 'late', name: 'Late', port: 'custom', severity: 'critical', appliesTo: ['.ts'], detached: true, ${tool},
};
`;
    const runner = createGateCache(root, () => undefined);
    expect(await runner.detachedIds()).toEqual([]);
    gateFile('late.gate.mjs', late);
    expect(await runner.detachedIds()).toEqual(['late']);
    const inline = await runner.runForFiles(['src/x.ts']);
    expect(inline.gates.map((gate) => gate.gate)).toEqual(['flag', 'second']);
    const detached = await runner.runDetached(['src/x.ts']);
    expect(detached.gates.map((gate) => [gate.gate, gate.findings.length])).toEqual([['late', 1]]);
    const cold = await createNodeGateRunner(root).runForFiles(['src/x.ts']);
    expect(cold.gates.map((gate) => gate.gate)).toContain('late');
    rmSync(path.join(gatesDir, 'late.gate.mjs'));
  });
});

describe('createGateCache related files', () => {
  it('asks every loaded gate, a tool gate and a detached one included, and reports a broken rule', async () => {
    const tool = `tool: { bin: 'node', args: () => [], output: 'tsc' }`;
    gateFile(
      'mirror.gate.mjs',
      `export const gate = { id: 'mirror', name: 'Mirror', port: 'custom', severity: 'critical', appliesTo: ['.ts'], detached: true, ${tool},
  related(file) { return file.endsWith('.test.ts') ? [file.replace('.test.ts', '.ts')] : []; },
};
`,
    );
    gateFile(
      'broken.gate.mjs',
      `export const gate = { id: 'broken', name: 'Broken', port: 'custom', severity: 'critical', appliesTo: ['.ts'], ${tool},
  related() { throw new Error('no rule'); },
};
`,
    );
    const reasons: string[] = [];
    const runner = createGateCache(root, (reason) => reasons.push(reason));
    expect(await runner.relatedFiles(['src/x.test.ts'])).toEqual(['src/x.ts']);
    expect(reasons).toEqual(['gate broken related("src/x.test.ts") named nothing: no rule']);
    rmSync(path.join(gatesDir, 'mirror.gate.mjs'));
    rmSync(path.join(gatesDir, 'broken.gate.mjs'));
  });
});

describe('createGateCache ignores', () => {
  it('applies a .pawignore edit to a warm runner', async () => {
    const runner = createGateCache(root, () => undefined);
    expect((await runner.runForFiles(['src/x.ts'])).overall).toBe('FAIL');
    writeFileSync(path.join(root, '.pawignore'), 'src\n');
    expect((await runner.runForFiles(['src/x.ts'])).overall).toBe('PASS');
    rmSync(path.join(root, '.pawignore'));
    expect((await runner.runForFiles(['src/x.ts'])).overall).toBe('FAIL');
  });
});

describe('createGateCache', () => {
  it('imports and gates on the first run', async () => {
    const report = await createGateCache(root, () => undefined).runForFiles(['src/x.ts']);
    expect(report.overall).toBe('FAIL');
    expect(report.summary.totalGates).toBe(2);
  });

  it('reuses cached gates on an unchanged run, and re-imports an edited gate', async () => {
    const runner = createGateCache(root, () => undefined);

    const first = await runner.runForFiles(['src/x.ts']);
    expect(first.overall).toBe('FAIL');

    const cachedHit = await runner.runForFiles(['src/x.ts']);
    expect(cachedHit.overall).toBe('FAIL');

    gateFile('flag.gate.mjs', gateFlagging('NONSENSE-TOKEN-NOT-PRESENT'));
    const afterEdit = await runner.runForFiles(['src/x.ts']);
    expect(afterEdit.overall).toBe('PASS');
  });

  it('drops a removed gate and skips an invalid module', async () => {
    const runner = createGateCache(root, () => undefined);
    const before = await runner.runForFiles(['src/x.ts']);
    expect(before.gates.some((g) => g.gate === 'second')).toBe(true);

    rmSync(path.join(gatesDir, 'second.gate.mjs'));
    gateFile('bogus.gate.mjs', NOT_A_GATE);
    const after = await runner.runForFiles(['src/x.ts']);

    expect(after.gates.some((g) => g.gate === 'second')).toBe(false);
    expect(after.summary.totalGates).toBe(1);
  });

  it('clears the cache when the gates directory is gone', async () => {
    const bare = mkdtempSync(path.join(tmpdir(), 'paw-bare-'));
    const runner = createGateCache(bare, () => undefined);
    const report = await runner.runForFiles(['src/x.ts']);
    expect(report.gates).toHaveLength(0);
    expect(report.overall).toBe('PASS');
    rmSync(bare, { recursive: true, force: true });
  });
});
