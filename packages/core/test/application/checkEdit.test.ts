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
  type LintFinding,
  type LinterRunner,
  type StorePort,
  type ToolPostEvent,
  type Violation,
} from '../../src/index.js';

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
    async outstanding() {
      return [];
    },
    async prune() {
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
      { store: store.port, gates: runnerOf([]), isIgnored: () => false },
      event([]),
    );
    expect(r).toEqual({ kind: 'noop' });
    expect(store.resolved).toHaveLength(0);
  });

  it('gates nothing when every edited path is pawignored, and clears its stale violations', async () => {
    const store = fakeStore();
    const r = await checkEdit(
      { store: store.port, gates: runnerOf([]), isIgnored: () => true },
      event(['.paw/config.json']),
    );
    expect(r).toEqual({ kind: 'noop' });
    expect(store.resolved).toEqual([{ path: '.paw/config.json', sessionId: 'sess-1' }]);
  });
});

describe('checkEdit — clean run', () => {
  it('clears stale violations and stays silent when gates pass', async () => {
    const store = fakeStore();
    const r = await checkEdit(
      { store: store.port, gates: runnerOf([result({ passed: true })]), isIgnored: () => false },
      event(['src/a.ts']),
    );
    expect(r).toEqual({ kind: 'noop' });
    expect(store.resolved).toEqual([{ path: 'src/a.ts', sessionId: 'sess-1' }]);
    expect(store.raised).toHaveLength(0);
  });

  it('ignores a failed non-critical (warning) gate', async () => {
    const store = fakeStore();
    const r = await checkEdit(
      {
        store: store.port,
        gates: runnerOf([
          result({ passed: false, severity: 'warning', findings: [{ file: 'src/a.ts', rule: 'style', message: 'nit' }] }),
        ]),
        isIgnored: () => false,
      },
      event(['src/a.ts']),
    );
    expect(r).toEqual({ kind: 'noop' });
    expect(store.raised).toHaveLength(0);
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
        isIgnored: () => false,
      },
      event(['src/a.ts']),
    );

    expect(r.kind).toBe('block');
    if (r.kind === 'block') {
      expect(r.reason).toContain('2 gate violation(s) across 1 rule type(s)');
      expect(r.reason).toContain('no-bad ×2: BADCODE present (e.g. src/a.ts:3)');
    }
    expect(store.resolved).toEqual([{ path: 'src/a.ts', sessionId: 'sess-1' }]);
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
      { store: store.port, gates: runnerOf([result({ findings })]), isIgnored: () => false },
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

  it('skips ignored paths but still gates the rest', async () => {
    const store = fakeStore();
    const gated: string[][] = [];
    const gates: GateRunner = {
      async runForFiles(paths) {
        gated.push([...paths]);
        return runnerOf([
          result({ findings: [{ file: 'src/a.ts', rule: 'no-bad', message: 'x' }] }),
        ]).runForFiles(paths);
      },
    };
    const r = await checkEdit(
      { store: store.port, gates, isIgnored: (p) => p.startsWith('dist/') },
      event(['dist/skip.js', 'src/a.ts']),
    );
    expect(gated).toEqual([['src/a.ts']]);
    expect(r.kind).toBe('block');
  });
});

describe('checkEdit — linter connectors', () => {
  /**
   * Linter runner answering fixed findings, recording what it was asked.
   *
   * @param findings - Findings to answer with.
   * @param seen - Accumulator for the paths it was handed.
   */
  const lintersOf = (findings: LintFinding[], seen: string[][] = []): LinterRunner => ({
    async runForFiles(paths) {
      seen.push([...paths]);
      return findings;
    },
  });

  it('records lint findings as deferred violations without blocking', async () => {
    const store = fakeStore();
    const seen: string[][] = [];
    const r = await checkEdit(
      {
        store: store.port,
        gates: runnerOf([result({ passed: true })]),
        isIgnored: () => false,
        linters: lintersOf(
          [{ filePath: 'src/a.ts', line: 3, rule: 'eslint/no-unused-vars', message: 'x unused' }],
          seen,
        ),
      },
      event(['src/a.ts']),
    );

    expect(r).toEqual({ kind: 'noop' });
    expect(seen).toEqual([['src/a.ts']]);
    expect(store.raised[0].violations).toEqual([
      {
        id: 0,
        filePath: 'src/a.ts',
        rule: 'eslint/no-unused-vars',
        message: 'x unused (line 3)',
        indirectFix: true,
      },
    ]);
  });

  it('raises lint findings beside critical gate findings, blocking on the gate alone', async () => {
    const store = fakeStore();
    const r = await checkEdit(
      {
        store: store.port,
        gates: runnerOf([
          result({ findings: [{ file: 'src/a.ts', rule: 'no-bad', message: 'bad' }] }),
        ]),
        isIgnored: () => false,
        linters: lintersOf([
          { filePath: 'src/a.ts', line: 0, rule: 'tsc/TS2304', message: 'Cannot find name' },
        ]),
      },
      event(['src/a.ts']),
    );

    expect(r.kind).toBe('block');
    expect(r.kind === 'block' && r.reason).toContain('no-bad');
    expect(r.kind === 'block' && r.reason).not.toContain('TS2304');
    expect(store.raised[0].violations.map((v) => [v.rule, v.indirectFix])).toEqual([
      ['no-bad', false],
      ['tsc/TS2304', true],
    ]);
  });

  it('records nothing when the linters find nothing', async () => {
    const store = fakeStore();
    const r = await checkEdit(
      {
        store: store.port,
        gates: runnerOf([result({ passed: true })]),
        isIgnored: () => false,
        linters: lintersOf([]),
      },
      event(['src/a.ts']),
    );
    expect(r).toEqual({ kind: 'noop' });
    expect(store.raised).toEqual([]);
    expect(store.resolved).toEqual([{ path: 'src/a.ts', sessionId: 'sess-1' }]);
  });
});
