/**
 * @fileoverview Unit tests for post-tool detector. Loop under test: ignored
 * edits or empty file lists return noop, clean gate run clears stale
 * violations and returns noop, critical run clears, records fresh findings,
 * returns `block`. Fake store records raise/resolve calls, fake runner
 * returns canned reports; every branch exercised to 100%.
 *
 * @module @paw/core/test/application/checkEdit
 */

import { describe, expect, it } from 'vitest';
import {
  checkEdit,
  type GateResult,
  type GateRunner,
  type HealthReport,
  type StorePort,
  type ToolPostEvent,
  type Violation,
} from '../../src/index.js';
import { report, scopedStore } from '../support/violations.js';

/**
 * Store fake. Record what detector raised and resolved.
 */
function fakeStore() {
  const raised: { violations: Violation[]; sessionId: string | null }[] = [];
  const resolved: { path: string; sessionId: string | null }[] = [];
  const port: StorePort = {
    async unresolvedFor() {
      return [];
    },
    async raise(violations, sessionId) {
      raised.push({ violations: [...violations], sessionId });
    },
    async resolveForFile(path, sessionId) {
      resolved.push({ path, sessionId });
      return 1;
    },
    async resolve() {
      return 0;
    },
    async outstanding() {
      return [];
    },
    async prune() {
      return 0;
    },
    async escalate() {
      return 0;
    },
    async purgeResolved() {
      return 0;
    },
  };
  return { port, raised, resolved };
}

/**
 * Gate result with defaults.
 *
 * @param over - Fields to override.
 */
const result = (over: Partial<GateResult> = {}): GateResult => ({
  gate: 'no-bad',
  passed: false,
  severity: 'critical',
  findings: [],
  stats: { filesChecked: 1, findingsCount: 0, durationMs: 0 },
  ...over,
});

/**
 * Runner return report built from given gate results.
 *
 * @param gates - The per-gate results.
 */
const runnerOf = (gates: GateResult[]): GateRunner => ({
  async runForFiles(): Promise<HealthReport> {
    return {
      timestamp: 't',
      mode: 'changed-only',
      changedFiles: null,
      blockOn: 'critical',
      overall: gates.some((g) => !g.passed) ? 'FAIL' : 'PASS',
      summary: {
        totalGates: gates.length,
        passed: gates.filter((g) => g.passed).length,
        failed: gates.filter((g) => !g.passed).length,
        totalFindings: gates.reduce((n, g) => n + g.findings.length, 0),
        hasCritical: gates.some((g) => !g.passed && g.severity === 'critical'),
      },
      gates,
    };
  },
});

/**
 * Post-tool event over given edited paths.
 *
 * @param editedPaths - The changed paths.
 * @param sessionId - The owning session.
 */
const event = (
  editedPaths: string[],
  sessionId: string | null = 'sess-1',
): ToolPostEvent => ({
  type: 'tool.post',
  sessionId,
  toolName: 'edit',
  editedPaths,
  failed: false,
});

describe('checkEdit — nothing to gate', () => {
  it('is a no-op when no files were edited', async () => {
    const store = fakeStore();
    const r = await checkEdit(
      { store: store.port, gates: runnerOf([]) },
      event([]),
    );
    expect(r).toEqual({ kind: 'noop' });
    expect(store.resolved).toHaveLength(0);
  });

});

describe('checkEdit — clean run', () => {
  it('clears stale violations and stays silent when gates pass', async () => {
    const store = fakeStore();
    const r = await checkEdit(
      { store: store.port, gates: runnerOf([result({ passed: true })]) },
      event(['src/a.ts']),
    );
    expect(r).toEqual({ kind: 'noop' });
    expect(store.resolved).toEqual([
      { path: 'src/a.ts', sessionId: 'sess-1' },
      { path: 'src/a.ts', sessionId: null },
    ]);
    expect(store.raised).toHaveLength(0);
  });

  it('asks the detached gates to run once the rows are replaced', async () => {
    const store = fakeStore();
    const asked: { paths: string[]; resolved: number }[] = [];
    await checkEdit(
      {
        store: store.port,
        gates: runnerOf([]),
        late: {
          request: (paths) => asked.push({ paths: [...paths], resolved: store.resolved.length }),
          lateRules: async () => () => false,
        },
      },
      event(['src/a.ts']),
    );
    expect(asked).toEqual([{ paths: ['src/a.ts'], resolved: 2 }]);
  });

  it('records a warning without blocking on it', async () => {
    const store = fakeStore();
    const r = await checkEdit(
      {
        store: store.port,
        gates: runnerOf([
          result({ severity: 'warning', findings: [{ file: 'src/a.ts', line: 4, rule: 'style', message: 'nit' }] }),
        ]),
      },
      event(['src/a.ts']),
    );
    expect(r).toEqual({ kind: 'noop' });
    expect(store.raised[0].violations).toEqual([
      { id: 0, filePath: 'src/a.ts', rule: 'style', message: 'nit (line 4)', indirectFix: true },
    ]);
  });

  it('blocks on the critical findings of a gate and only records its warnings', async () => {
    const store = fakeStore();
    const r = await checkEdit(
      {
        store: store.port,
        gates: runnerOf([
          result({
            findings: [
              { file: 'src/a.ts', rule: 'hard', message: 'bad' },
              { file: 'src/a.ts', rule: 'soft', message: 'nit', severity: 'warning' },
            ],
          }),
        ]),
      },
      event(['src/a.ts']),
    );
    expect(r.kind === 'block' && r.reason).toContain('1 gate violation(s)');
    expect(r.kind === 'block' && r.reason).not.toContain('soft');
    expect(store.raised[0].violations.map((v) => [v.rule, v.indirectFix])).toEqual([
      ['hard', false],
      ['soft', true],
    ]);
  });
});

describe('checkEdit — related files', () => {
  it('gates a related file with a row, clears what it no longer finds, and neither records nor blocks on it', async () => {
    const store = scopedStore();
    const missing = { id: 7, filePath: 'src/a.ts', rule: 'missing-test', message: 'none', indirectFix: true };
    const jsdoc = { ...missing, id: 8, rule: 'jsdoc', indirectFix: false };
    await store.raise([missing, jsdoc], 'other-session');
    const gated: string[][] = [];
    const gates: GateRunner = {
      async runForFiles(paths) {
        gated.push([...paths]);
        return report([{ file: 'src/a.ts', rule: 'jsdoc', message: 'missing', severity: 'critical' }]);
      },
    };
    const related = { relatedFiles: async () => ['src/a.ts', 'src/none.ts'] };
    const r = await checkEdit({ store, gates, related }, event(['src/a.test.ts']));
    expect(r).toEqual({ kind: 'noop' });
    expect(gated).toEqual([['src/a.test.ts', 'src/a.ts']]);
    expect(await store.outstanding()).toEqual([jsdoc]);
    expect(store.scopeOf('src/a.ts')).toEqual(['other-session']);
  });

  it('gates only the edited paths when no related file has a row', async () => {
    const gated: string[][] = [];
    const gates: GateRunner = {
      async runForFiles(paths) {
        gated.push([...paths]);
        return report([]);
      },
    };
    const related = { relatedFiles: async () => ['src/a.ts'] };
    await checkEdit({ store: scopedStore(), gates, related }, event(['src/a.test.ts']));
    expect(gated).toEqual([['src/a.test.ts']]);
  });
});

describe('checkEdit — critical run blocks and records', () => {
  it('clears then raises the critical findings and returns block', async () => {
    const store = fakeStore();
    const r = await checkEdit(
      {
        store: store.port,
        gates: runnerOf([
          result({
            findings: [
              { file: 'src/a.ts', line: 3, rule: 'no-bad', message: 'BADCODE present' },
              { file: 'src/a.ts', rule: 'no-bad', message: 'another', indirectFix: true },
            ],
          }),
        ]),
      },
      event(['src/a.ts']),
    );

    expect(r.kind).toBe('block');
    if (r.kind === 'block') {
      expect(r.reason).toContain('2 gate violation(s) across 1 rule type(s)');
      expect(r.reason).toContain('no-bad ×2: BADCODE present (e.g. src/a.ts:3)');
    }
    expect(store.raised).toHaveLength(1);
    expect(store.raised[0].violations).toEqual([
      { id: 0, filePath: 'src/a.ts', rule: 'no-bad', message: 'BADCODE present', indirectFix: false },
      { id: 0, filePath: 'src/a.ts', rule: 'no-bad', message: 'another', indirectFix: true },
    ]);
  });

  it('collapses many findings to one line per rule and caps the rest', async () => {
    const store = fakeStore();
    const findings = Array.from({ length: 14 }, (_, i) => ({
      file: `src/f${i}.ts`,
      rule: `rule-${i}`,
      message: 'x'.repeat(200),
    }));
    const r = await checkEdit(
      { store: store.port, gates: runnerOf([result({ findings })]) },
      event(['src/f0.ts']),
    );

    expect(r.kind).toBe('block');
    if (r.kind === 'block') {
      expect(r.reason).toContain('14 gate violation(s) across 14 rule type(s)');
      expect(r.reason).toContain('rule-0: ');
      expect(r.reason).toContain('…');
      expect(r.reason).toContain('…and 2 more rule type(s)');
      expect(r.reason).not.toContain('rule-13');
    }
  });

  it('hands every edited path to the gate runner, which applies the ignores', async () => {
    const gated: string[][] = [];
    const gates: GateRunner = {
      async runForFiles(paths) {
        gated.push([...paths]);
        return runnerOf([]).runForFiles(paths);
      },
    };
    await checkEdit({ store: fakeStore().port, gates }, event(['dist/skip.js', 'src/a.ts']));
    expect(gated).toEqual([['dist/skip.js', 'src/a.ts']]);
  });
});
