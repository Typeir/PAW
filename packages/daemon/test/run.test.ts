/**
 * Run Reporting Tests
 *
 * @fileoverview Console learns about a run from these events: the token meter
 * counts tokens a port carries and lets failures pass through. A finished
 * dispatch maps to the herd exactly as the core report does. A refused plan
 * reports an empty herd.
 *
 * @module @paw/daemon/test/run
 */

import {
  failedMember,
  judgeViolations,
  proveMember,
  type DispatchEvent,
  type DispatchResult,
  type ModelPort,
} from '@paw/core';
import { describe, expect, it } from 'vitest';
import { meterPort, toRunProgress, trackRun } from '../src/application/run.js';

const inner: ModelPort = {
  complete: async (request) => ({
    content: `ran: ${request.prompt}`,
    inputTokens: request.prompt.length,
    outputTokens: 2,
  }),
};

describe('meterPort', () => {
  it('counts nothing before a call and totals every call after', async () => {
    const metered = meterPort(inner);
    expect(metered.usage()).toEqual({ spendUsd: 0, tokensIn: 0, tokensOut: 0 });

    await metered.port.complete({ model: 'm', prompt: 'abc' });
    await metered.port.complete({ model: 'm', prompt: 'de' });

    expect(metered.usage()).toEqual({ spendUsd: 0, tokensIn: 5, tokensOut: 4 });
  });

  it('passes the model’s answer through untouched', async () => {
    const metered = meterPort(inner);
    await expect(metered.port.complete({ model: 'm', prompt: 'hi' })).resolves.toMatchObject({
      content: 'ran: hi',
    });
  });

  it('lets a failed call through instead of counting it as free', async () => {
    const broken: ModelPort = {
      complete: async () => {
        throw new Error('provider down');
      },
    };
    const metered = meterPort(broken);
    await expect(metered.port.complete({ model: 'm', prompt: 'hi' })).rejects.toThrow(
      'provider down',
    );
    expect(metered.usage().tokensIn).toBe(0);
  });
});

describe('toRunProgress', () => {
  it('maps outcomes to the herd, counting done, skipped, and confirmed', () => {
    const result: DispatchResult = {
      released: true,
      findings: [],
      outcomes: [
        { member: 0, key: 'a.mdx', state: 'done', content: 'wrote a' },
        { member: 1, key: 'b.mdx', state: 'skipped' },
        { member: 2, key: 'c.mdx', state: 'done', content: 'wrote c' },
      ],
    };
    expect(toRunProgress(result, '15-40-02', '2026-08-05T15:40:02.000Z', [])).toEqual({
      id: '15-40-02',
      startedAt: '2026-08-05T15:40:02.000Z',
      skipped: 1,
      done: 2,
      running: 0,
      failed: 0,
      confirmed: 2,
      members: [
        { member: 0, key: 'a.mdx', state: 'done', level: null },
        { member: 1, key: 'b.mdx', state: 'skipped', level: null },
        { member: 2, key: 'c.mdx', state: 'done', level: null },
      ],
    });
  });

  it('reports an empty herd for a plan the doctor refused', () => {
    const refused: DispatchResult = {
      released: false,
      findings: [{ check: 'count', ok: false }],
      outcomes: [],
    };
    expect(toRunProgress(refused, 'r', 't', [])).toMatchObject({
      done: 0,
      skipped: 0,
      confirmed: 0,
      members: [],
    });
  });

  it('fails a member whose proof failed, naming why, and confirms only the rest', () => {
    const result: DispatchResult = {
      released: true,
      findings: [],
      outcomes: [
        { member: 0, key: 'cart', state: 'done', content: 'ok' },
        { member: 1, key: 'pay', state: 'done', content: 'ok' },
        { member: 2, key: 'orders', state: 'done', content: 'ok' },
      ],
    };
    const cart = judgeViolations(
      [proveMember(0, 'cart', true, [{ path: 'src/cart.ts', state: 'written' }])],
      [{ id: 1, filePath: 'src/cart.ts', rule: 'no-console', message: 'm', indirectFix: false }],
    )[0];
    const proofs = [
      cart,
      proveMember(1, 'pay', true, [{ path: 'src/pay.ts', state: 'empty' }]),
      proveMember(2, 'orders', true, [{ path: 'src/orders.ts', state: 'written' }]),
    ];

    expect(toRunProgress(result, 'r', 't', proofs)).toEqual({
      id: 'r',
      startedAt: 't',
      skipped: 0,
      done: 1,
      running: 0,
      failed: 2,
      confirmed: 1,
      members: [
        {
          member: 0,
          key: 'cart',
          state: 'failed',
          level: null,
          note: 'src/cart.ts holds 1 open violation(s): no-console',
        },
        {
          member: 1,
          key: 'pay',
          state: 'failed',
          level: null,
          note: 'declared file is empty: src/pay.ts',
        },
        { member: 2, key: 'orders', state: 'done', level: null },
      ],
    });
  });
});

describe('trackRun', () => {
  /**
   * Event the dispatcher emits when a member starts.
   *
   * @param {number} member - Member index.
   * @param {number} total - Plan member count.
   * @returns {DispatchEvent} Event.
   */
  const started = (member: number, total = 3): DispatchEvent => ({
    phase: 'started',
    member,
    key: `m${member}.mdx`,
    total,
  });

  /**
   * Event the dispatcher emits when a member settles.
   *
   * @param {number} member - Member index.
   * @param {'done' | 'skipped'} state - How member finish.
   * @param {string} [content] - What model return.
   * @returns {DispatchEvent} Event.
   */
  const settled = (
    member: number,
    state: 'done' | 'skipped',
    content?: string,
  ): DispatchEvent => ({
    phase: 'settled',
    member,
    key: `m${member}.mdx`,
    total: 3,
    outcome: { member, key: `m${member}.mdx`, state, ...(content === undefined ? {} : { content }) },
  });

  it('reports a member as running from the moment it starts', () => {
    const tracker = trackRun('r', 't');
    const progress = tracker.apply(started(0));

    expect(progress.running).toBe(1);
    expect(progress.done).toBe(0);
    expect(progress.members).toEqual([{ member: 0, key: 'm0.mdx', state: 'running', level: null }]);
  });

  it('moves a member out of running when it settles', () => {
    const tracker = trackRun('r', 't');
    tracker.apply(started(0));
    const progress = tracker.apply(settled(0, 'done', 'output'));

    expect(progress.running).toBe(0);
    expect(progress.done).toBe(1);
    expect(progress.confirmed).toBe(1);
    expect(progress.members).toEqual([{ member: 0, key: 'm0.mdx', state: 'done', level: null }]);
  });

  it('counts a skip as settled but neither done nor confirmed', () => {
    const tracker = trackRun('r', 't');
    tracker.apply(started(0));
    const progress = tracker.apply(settled(0, 'skipped'));

    expect(progress.skipped).toBe(1);
    expect(progress.done).toBe(0);
    expect(progress.confirmed).toBe(0);
  });

  it('counts a member that ran but returned nothing as done, not confirmed', () => {
    const tracker = trackRun('r', 't');
    tracker.apply(started(0));
    const progress = tracker.apply(settled(0, 'done'));

    // `confirmed` = output captured. A member returning no content produces no work.
    expect(progress.done).toBe(1);
    expect(progress.confirmed).toBe(0);
  });

  it('keeps members in plan order however the events interleave', () => {
    const tracker = trackRun('r', 't');
    tracker.apply(started(0));
    tracker.apply(started(2));
    tracker.apply(settled(2, 'done', 'x'));
    tracker.apply(started(1));
    const progress = tracker.apply(settled(0, 'skipped'));

    expect(progress.members.map((m) => m.member)).toEqual([0, 1, 2]);
    expect(progress.members.map((m) => m.state)).toEqual(['skipped', 'running', 'done']);
    expect(progress.running).toBe(1);
  });

  it('agrees with the finished result once every member has settled', () => {
    const tracker = trackRun('r', 't');
    for (const member of [0, 1, 2]) {
      tracker.apply(started(member));
    }
    tracker.apply(settled(0, 'done', 'a'));
    tracker.apply(settled(1, 'skipped'));
    tracker.apply(settled(2, 'done', 'c'));

    const result: DispatchResult = {
      released: true,
      findings: [],
      outcomes: [
        { member: 0, key: 'm0.mdx', state: 'done', content: 'a' },
        { member: 1, key: 'm1.mdx', state: 'skipped' },
        { member: 2, key: 'm2.mdx', state: 'done', content: 'c' },
      ],
    };

    // Live view matches the authoritative end-of-run view when the run finishes.
    expect(tracker.progress()).toEqual(toRunProgress(result, 'r', 't', []));
  });

  it('counts a failed member as failed with its reason, and agrees with the finished result', () => {
    const tracker = trackRun('r', 't');
    tracker.apply(started(0));
    tracker.apply(started(1));
    tracker.apply(settled(0, 'done', 'a'));
    const reason = 'Timeout after 600000ms waiting for session.idle';
    const failedOutcome = { member: 1, key: 'm1.mdx', state: 'failed' as const, reason };
    const progress = tracker.apply({ phase: 'settled', member: 1, key: 'm1.mdx', total: 2, outcome: failedOutcome });

    expect(progress).toMatchObject({ done: 1, failed: 1, skipped: 0, confirmed: 1, running: 0 });
    expect(progress.members[1]).toEqual({
      member: 1,
      key: 'm1.mdx',
      state: 'failed',
      level: null,
      note: `model call failed: ${reason}`,
    });
    const result: DispatchResult = {
      released: true,
      findings: [],
      outcomes: [{ member: 0, key: 'm0.mdx', state: 'done', content: 'a' }, failedOutcome],
    };
    expect(toRunProgress(result, 'r', 't', [failedMember(1, 'm1.mdx', reason)])).toEqual(progress);
  });

  it('notes a failed member that carries no reason', () => {
    const tracker = trackRun('r', 't');
    const progress = tracker.apply({
      phase: 'settled',
      member: 0,
      key: 'm0.mdx',
      total: 1,
      outcome: { member: 0, key: 'm0.mdx', state: 'failed' },
    });
    expect(progress.members[0]?.note).toBe('model call failed: ');
  });

  it('ignores a settled event that carries no outcome', () => {
    const tracker = trackRun('r', 't');
    tracker.apply(started(0));
    const progress = tracker.apply({ phase: 'settled', member: 0, key: 'm0.mdx', total: 3 });

    expect(progress.running).toBe(0);
    expect(progress.members).toEqual([]);
  });

  it('starts empty', () => {
    expect(trackRun('r', 't').progress()).toEqual({
      id: 'r',
      startedAt: 't',
      skipped: 0,
      done: 0,
      running: 0,
      failed: 0,
      confirmed: 0,
      members: [],
    });
  });
});
