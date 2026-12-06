/**
 * PAW Session End Tests
 *
 * @fileoverview Cover `endSession`: the switch, a missing session id, and the
 * purge.
 *
 * @module @paw/core/test/application/endSession
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { endSession, RESOLVED_RETENTION_DAYS, type SessionEndEvent } from '../../src/index.js';
import { scopedStore } from '../support/violations.js';

/**
 * End a session and report which store calls it made.
 *
 * @param {Partial<SessionEndEvent>} over - Event fields to override.
 * @param {boolean} on - Escalation switch.
 * @returns {Promise<unknown[][]>} Calls, in order.
 */
async function callsOf(over: Partial<SessionEndEvent>, on: boolean): Promise<unknown[][]> {
  const calls: unknown[][] = [];
  const store = {
    ...scopedStore(),
    escalate: async (sessionId: string) => calls.push(['escalate', sessionId]),
    purgeResolved: async (days: number) => calls.push(['purge', days]),
  };
  const response = await endSession(
    { store, escalates: async () => on },
    { type: 'session.end', sessionId: 'A', reason: 'user_exit', ...over },
  );
  expect(response).toEqual({ kind: 'noop' });
  return calls;
}

describe('endSession', () => {
  const purge = ['purge', RESOLVED_RETENTION_DAYS];

  it('escalates, then purges, when the switch is on', async () => {
    expect(await callsOf({}, true)).toEqual([['escalate', 'A'], purge]);
  });

  it.each([
    ['the switch is off', {}, false],
    ['there is no session id', { sessionId: null }, true],
  ])('only purges when %s', async (_why, over, on) => {
    expect(await callsOf(over, on)).toEqual([purge]);
  });
});
