/**
 * PAW Commit Approval Tests
 *
 * @fileoverview Cover which gates qualify, how refusals become requests, the life
 * of an approval, and the text the operator decides on.
 *
 * @module @paw/core/test/domain/commitApproval
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import {
  approvalState,
  approveRequest,
  describeApproval,
  withApproval,
  withRequests,
  type CommitApproval,
} from '../../src/domain/commitApproval.js';
import { GATE_ERROR_RULE, type GateResult, type QualityGate } from '../../src/domain/gate.js';

const NOW = new Date('2026-12-06T10:00:00.000Z');
const later = (minutes: number): Date => new Date(NOW.getTime() + minutes * 60_000);
const STAGED = { tree: 'a'.repeat(40), head: 'h1' };
const finding = { file: 'a.test.ts', line: 3, rule: 'skip', message: 'skipped' };

const gateOf = (over: Partial<QualityGate> = {}): QualityGate => ({
  id: 'weak',
  name: 'Weak',
  port: 'custom',
  severity: 'critical',
  appliesTo: ['.ts'],
  noDirectives: true,
  approvable: true,
  check: async () => resultOf(),
  ...over,
});

const resultOf = (over: Partial<GateResult> = {}): GateResult => ({
  gate: 'weak',
  passed: false,
  severity: 'critical',
  findings: [finding],
  stats: { filesChecked: 1, findingsCount: 1, durationMs: 0 },
  ...over,
});

const refused = resultOf({ approvable: true });

/**
 * Records after one refusal.
 */
const requested = (): readonly CommitApproval[] => withRequests([], [refused], STAGED, NOW);

/**
 * Records after one refusal and its approval.
 */
const approved = (): readonly CommitApproval[] => {
  const edit = approveRequest(requested(), `weak@${NOW.toISOString()}`, later(1));
  return edit.ok ? edit.records : [];
};

describe('withApproval', () => {
  const all = new Set(['weak', 'secrets']);

  it('passes an approved gate and marks an unapproved one', () => {
    expect(withApproval(gateOf(), resultOf(), all)).toMatchObject({
      passed: true,
      findings: [],
      approvable: true,
      approved: true,
    });
    expect(withApproval(gateOf(), resultOf(), new Set())).toEqual(refused);
    const clean = resultOf({ passed: true, findings: [] });
    expect(withApproval(gateOf(), clean, all)).toEqual({ ...clean, approvable: true });
  });

  it.each([
    ['does not declare it', gateOf({ approvable: undefined })],
    ['accepts directives', gateOf({ noDirectives: undefined })],
    ['scans for secrets', gateOf({ id: 'secrets' })],
  ])('never touches a gate that %s', (_why, gate) => {
    const result = resultOf();
    expect(withApproval(gate, result, all)).toBe(result);
  });

  it('never touches a gate that threw', () => {
    const result = resultOf({ findings: [{ ...finding, rule: GATE_ERROR_RULE }] });
    expect(withApproval(gateOf(), result, all)).toBe(result);
  });
});

describe('withRequests', () => {
  it('records a critical refusal of an approvable gate, and nothing else', () => {
    const others = [
      resultOf({ gate: 'plain' }),
      resultOf({ gate: 'soft', approvable: true, severity: 'warning' }),
      resultOf({ gate: 'clean', approvable: true, passed: true, findings: [] }),
    ];
    expect(withRequests([], [refused, ...others], STAGED, NOW)).toEqual([
      {
        id: 'weak@2026-12-06T10:00:00.000Z',
        gate: 'weak',
        ...STAGED,
        findings: [finding],
        requestedAt: '2026-12-06T10:00:00.000Z',
      },
    ]);
  });

  it('goes by the severity of the findings before that of the gate', () => {
    const mild = resultOf({ approvable: true, findings: [{ ...finding, severity: 'warning' }] });
    const mixed = resultOf({
      gate: 'soft',
      approvable: true,
      severity: 'warning',
      findings: [finding, { ...finding, severity: 'critical' }],
    });
    expect(withRequests([], [mild, mixed], STAGED, NOW).map(({ gate }) => gate)).toEqual(['soft']);
  });

  it('keeps the request of an unchanged retry', () => {
    expect(withRequests(requested(), [refused], STAGED, later(1))).toEqual(requested());
  });

  it.each([
    ['tree', refused, { ...STAGED, tree: 'b' }],
    ['parent commit', refused, { ...STAGED, head: 'h2' }],
    ['findings', { ...refused, findings: [{ ...finding, line: 4 }] }, STAGED],
  ])('replaces the open request when the %s changed', (_what, result, staged) => {
    const records = withRequests(requested(), [result], staged, later(1));
    expect(records.map(({ id }) => id)).toEqual([`weak@${later(1).toISOString()}`]);
  });

  it('drops the open request once the gate passes, and keeps it while the gate did not run', () => {
    const passed = resultOf({ approvable: true, passed: true, findings: [] });
    expect(withRequests(requested(), [passed], STAGED, NOW)).toEqual([]);
    expect(withRequests(requested(), [], STAGED, NOW)).toEqual(requested());
  });

  it('keeps every approval, and asks anew after one', () => {
    expect(withRequests(approved(), [refused], STAGED, later(20))).toEqual([
      ...approved(),
      expect.objectContaining({ id: `weak@${later(20).toISOString()}` }),
    ]);
  });
});

describe('approveRequest', () => {
  it('approves an open request for 15 minutes, beside others', () => {
    const other = withRequests([], [{ ...refused, gate: 'other' }], STAGED, NOW);
    const edit = approveRequest([...other, ...requested()], 'weak@2026-12-06T10:00:00.000Z', NOW);
    expect(edit).toMatchObject({
      ok: true,
      approval: { approvedAt: '2026-12-06T10:00:00.000Z', expiresAt: '2026-12-06T10:15:00.000Z' },
    });
    expect(edit.ok && edit.records[0]).toBe(other[0]);
  });

  it('refuses a request that is approved or gone', () => {
    const reason = 'this request is no longer open';
    expect(approveRequest(approved(), approved()[0].id, NOW)).toEqual({ ok: false, reason });
    expect(approveRequest([], 'weak@x', NOW)).toEqual({ ok: false, reason });
  });
});

describe('approvalState', () => {
  it('follows a request from open to its end', () => {
    expect(approvalState(requested()[0], NOW)).toBe('open');
    expect(approvalState(approved()[0], later(15.9))).toBe('approved');
    expect(approvalState(approved()[0], later(16))).toBe('expired');
    expect(approvalState({ ...approved()[0], usedAt: 'x' }, later(99))).toBe('used');
  });
});

describe('describeApproval', () => {
  it('names gate, state, content, times, and findings', () => {
    expect(describeApproval({ ...approved()[0], usedAt: 'T' }, NOW)).toEqual([
      'weak · used · 1 finding(s) · content aaaaaaaaaaaa',
      '  refused 2026-12-06T10:00:00.000Z · approved 2026-12-06T10:01:00.000Z until 2026-12-06T10:16:00.000Z · used T',
      '  a.test.ts:3  skip: skipped',
    ]);
  });

  it('prints no control character and no endless list', () => {
    const { line: _line, ...noLine } = finding;
    const findings = Array.from({ length: 22 }, () => ({ ...noLine, file: 'a\u001b[2J‮b .ts' }));
    const lines = describeApproval({ ...requested()[0], findings }, NOW);
    expect(lines[2]).toBe('  a?[2J?b?.ts  skip: skipped');
    expect(lines).toHaveLength(23);
    expect(lines.at(-1)).toBe('  …and 2 more');
  });
});
