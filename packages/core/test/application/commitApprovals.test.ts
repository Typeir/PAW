/**
 * PAW Commit Approvals Tests
 *
 * @fileoverview Cover the use case over in-memory ports: one commit per approval,
 * exact content, expiry, and what is written when.
 *
 * @module @paw/core/test/application/commitApprovals
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { createCommitApprovals } from '../../src/application/commitApprovals.js';
import type { CommitApproval } from '../../src/domain/commitApproval.js';
import type { GateResult, HealthReport } from '../../src/domain/gate.js';

const finding = { file: 'a.test.ts', rule: 'skip', message: 'skipped' };

/**
 * Report of a commit run.
 *
 * @param overall - Aggregate result.
 * @param gates - Results, as parts of one.
 */
const report = (overall: 'PASS' | 'FAIL', ...gates: Partial<GateResult>[]): HealthReport =>
  ({
    overall,
    gates: gates.map((part) => ({
      gate: 'weak',
      passed: false,
      severity: 'critical',
      findings: [finding],
      approvable: true,
      ...part,
    })),
  }) as HealthReport;

const REFUSED = report('FAIL', {});
const PASSED = report('PASS', { passed: true, findings: [], approved: true });

/**
 * Approvals over memory, with the knobs the tests turn.
 */
const rig = () => {
  const state = {
    records: [] as readonly CommitApproval[],
    content: { tree: 't1', head: 'h1' },
    committed: [] as string[],
    minute: 0,
    writes: 0,
    stagedReads: 0,
  };
  const approvals = createCommitApprovals({
    file: {
      read: async () => state.records,
      write: async (records) => {
        state.records = records;
        state.writes += 1;
      },
    },
    staged: {
      read: async () => {
        state.stagedReads += 1;
        return state.content;
      },
      wasCommitted: async (tree) => state.committed.includes(tree),
    },
    now: () => new Date(Date.UTC(2026, 11, 6, 10, state.minute)),
  });
  const refuseAndApprove = async (): Promise<void> => {
    const { asked } = await approvals.settle(REFUSED);
    expect(await approvals.approve(asked[0].id)).toMatchObject({ ok: true, approval: { gate: 'weak' } });
  };
  return { state, approvals, refuseAndApprove };
};

describe('createCommitApprovals', () => {
  it('records a refusal once, and approves it', async () => {
    const { state, approvals, refuseAndApprove } = rig();
    await refuseAndApprove();
    expect(state.writes).toBe(2);
    expect([...(await approvals.approvedGates())]).toEqual(['weak']);
    expect(await approvals.approve(state.records[0].id)).toMatchObject({ ok: false });
    expect(state.writes).toBe(2);
  });

  it('writes nothing for an unchanged retry or a run without an approvable gate', async () => {
    const { state, approvals } = rig();
    await approvals.settle(REFUSED);
    expect((await approvals.settle(REFUSED)).asked).toHaveLength(1);
    expect(await approvals.settle(report('FAIL', { approvable: undefined }))).toEqual({ asked: [], used: [] });
    expect(state.writes).toBe(1);
  });

  it('asks git nothing while no approval is in force', async () => {
    const { state, approvals } = rig();
    expect((await approvals.approvedGates()).size).toBe(0);
    expect(state.stagedReads).toBe(0);
  });

  it('does not cover other content, another parent, or a late commit', async () => {
    const { state, approvals, refuseAndApprove } = rig();
    await refuseAndApprove();
    state.content = { tree: 't2', head: 'h1' };
    expect((await approvals.approvedGates()).size).toBe(0);
    state.content = { tree: 't1', head: 'h2' };
    expect((await approvals.approvedGates()).size).toBe(0);
    state.content = { tree: 't1', head: 'h1' };
    state.minute = 14;
    expect((await approvals.approvedGates()).size).toBe(1);
    state.minute = 15;
    expect((await approvals.approvedGates()).size).toBe(0);
  });

  it('ends with the commit made with it, and outlives one that did not happen', async () => {
    const { state, approvals, refuseAndApprove } = rig();
    await refuseAndApprove();
    expect((await approvals.settle(PASSED)).used).toHaveLength(1);
    expect((await approvals.approvedGates()).size).toBe(1);
    state.committed.push('t1');
    expect((await approvals.approvedGates()).size).toBe(0);

    state.minute = 5;
    await refuseAndApprove();
    expect([...(await approvals.approvedGates())]).toEqual(['weak']);
    expect((await approvals.settle(PASSED)).used).toHaveLength(1);
    expect((await approvals.list()).map(({ state: at, usedAt }) => [at, usedAt])).toEqual([
      ['used', '2026-12-06T10:05:00.000Z'],
      ['used', '2026-12-06T10:00:00.000Z'],
    ]);
  });

  it('is not used by a commit another gate refuses', async () => {
    const { state, approvals, refuseAndApprove } = rig();
    await refuseAndApprove();
    const other = report('FAIL', { passed: true, findings: [], approved: true }, { gate: 'other', approvable: undefined });
    expect(await approvals.settle(other)).toEqual({ asked: [], used: [] });
    expect(state.records[0].usedAt).toBeUndefined();
  });
});
