/**
 * PAW gate execution test.
 *
 * @fileoverview Cover {@link executeGates} gate selection: a gate whose
 * `appliesTo` matches no edited path is reported passed and never called; a
 * gate that declares no extensions, sees every file, or omits `appliesTo` runs
 * for every path. A deleted path counts for a gate that gets deletions.
 *
 * @module @paw/adapters/test/gate/gateExec
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GateResult, QualityGate } from '@paw/core';
import { executeGates, gateApplies } from '../../src/gate/gateExec.js';

let root: string;

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'paw-gate-exec-'));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/**
 * Gate that counts its calls and always finds one problem.
 *
 * @param {string} id - Gate id.
 * @param {string[]} appliesTo - Declared extensions.
 * @returns {{ gate: QualityGate; calls: () => number }} The gate and its call count.
 */
function countingGate(id: string, appliesTo: string[]): { gate: QualityGate; calls: () => number } {
  let calls = 0;
  const gate: QualityGate = {
    id,
    name: id,
    port: 'custom',
    severity: 'critical',
    appliesTo,
    check: async (): Promise<GateResult> => {
      calls += 1;
      return {
        gate: id,
        passed: false,
        severity: 'critical',
        findings: [{ file: 'x', rule: id, message: 'found' }],
      } as GateResult;
    },
  } as QualityGate;
  return { gate, calls: () => calls };
}

describe('gateApplies', () => {
  it('matches a path by declared extension', () => {
    const { gate } = countingGate('ts', ['.ts', '.tsx']);
    expect(gateApplies(gate, ['answers/q1.md', 'src/a.tsx'])).toBe(true);
    expect(gateApplies(gate, ['answers/q1.md'])).toBe(false);
  });

  it('applies to every path when the gate declares no extensions or omits appliesTo', () => {
    expect(gateApplies(countingGate('all', []).gate, ['answers/q1.md'])).toBe(true);
    const bare = { ...countingGate('bare', ['.ts']).gate, appliesTo: undefined } as unknown as QualityGate;
    expect(gateApplies(bare, ['answers/q1.md'])).toBe(true);
  });
});

describe('executeGates', () => {
  it('never skips the secrets gate or one that declares everyFile', async () => {
    const secrets = countingGate('secrets', ['.env']);
    const every = countingGate('every', ['.ts']);
    const gates = [secrets.gate, { ...every.gate, everyFile: true }];
    await executeGates(root, ['answers/q1.md'], gates, 'critical');
    expect([secrets.calls(), every.calls()]).toEqual([1, 1]);
  });

  it('counts a path the commit deletes only for a gate that gets deletions', async () => {
    const plain = countingGate('plain', ['.ts']);
    const deletions = countingGate('deletions', ['.ts']);
    const gates = [plain.gate, { ...deletions.gate, deletions: true }];
    const commit = { deleted: ['src/a.ts'], approved: new Set<string>() };
    await executeGates(root, ['answers/q1.md'], gates, 'critical', commit);
    expect([plain.calls(), deletions.calls()]).toEqual([0, 1]);
  });

  it('never calls a gate that applies to no edited path and reports it passed', async () => {
    const ts = countingGate('type-script', ['.ts']);
    const md = countingGate('content', ['.md']);
    const report = await executeGates(root, ['answers/q1.md'], [ts.gate, md.gate], 'critical');

    expect(ts.calls()).toBe(0);
    expect(md.calls()).toBe(1);
    expect(report.summary.totalGates).toBe(2);
    expect(report.gates.find((g) => g.gate === 'type-script')).toEqual({
      gate: 'type-script',
      passed: true,
      severity: 'info',
      findings: [],
      stats: { filesChecked: 0, findingsCount: 0, durationMs: 0 },
    });
    expect(report.overall).toBe('FAIL');
  });

  it('passes overall when only inapplicable gates would have failed', async () => {
    const ts = countingGate('type-script', ['.ts']);
    const report = await executeGates(root, ['answers/q1.md'], [ts.gate], 'critical');
    expect(report.overall).toBe('PASS');
    expect(ts.calls()).toBe(0);
  });
});
