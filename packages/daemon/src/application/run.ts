/**
 * PAW Daemon Run Reporting
 *
 * @fileoverview Map dispatch results and events to console run progress and
 * meter token usage. `dispatchSwarm` reports each member done, skipped, or
 * failed.
 * Token count happens here; `meterPort` wraps the model port and sums input
 * and output tokens. Console spend meter counts tokens sent and received.
 * `spendUsd` stays zero; the price list does not cross this boundary.
 *
 * @module @paw/daemon/run
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import {
  failedMember,
  proofFailures,
  type BudgetSummary,
  type DispatchEvent,
  type DispatchResult,
  type MemberOutcome,
  type MemberProof,
  type MemberView,
  type ModelPort,
  type RunProgress,
} from '@paw/core';

/**
 * Model port. Count what pass through.
 *
 * @interface MeteredPort
 * @property {ModelPort} port - Port to hand dispatcher.
 * @property {() => BudgetSummary} usage - Tokens counted so far.
 */
export interface MeteredPort {
  readonly port: ModelPort;
  usage(): BudgetSummary;
}

/**
 * Wrap model port. Count every completion usage. Errors are not swallowed;
 * a failed `complete` call propagates to the dispatcher.
 *
 * @param {ModelPort} inner - Port doing real work.
 * @returns {MeteredPort} Metered port and running total.
 */
export function meterPort(inner: ModelPort): MeteredPort {
  let tokensIn = 0;
  let tokensOut = 0;
  return {
    port: {
      complete: async (request) => {
        const response = await inner.complete(request);
        tokensIn += response.inputTokens;
        tokensOut += response.outputTokens;
        return response;
      },
    },
    usage: () => ({ spendUsd: 0, tokensIn, tokensOut }),
  };
}

/**
 * Console note for a failed member, worded as its end-of-run proof words it.
 *
 * @param {MemberOutcome} outcome - A `failed` outcome.
 * @returns {string} The note.
 */
function failureNote(outcome: MemberOutcome): string {
  return proofFailures(failedMember(outcome.member, outcome.key, outcome.reason ?? '')).join('; ');
}

/**
 * Track a run while it runs.
 *
 * Live tracker reports the same fields from the same events the dispatcher
 * emits. Member state `running` from start until settle. Totals are direct
 * counts. Without live progress, a long run against a real provider shows
 * nothing for minutes and looks identical to a hung run.
 *
 * @interface RunTracker
 * @property {(event: DispatchEvent) => RunProgress} apply - Fold one dispatch event, return run as now stand.
 * @property {() => RunProgress} progress - Run as now stand.
 */
export interface RunTracker {
  apply(event: DispatchEvent): RunProgress;
  progress(): RunProgress;
}

/**
 * Track a run. Members move into the settled or running set.
 *
 * @param {string} id - Run id.
 * @param {string} startedAt - Run start timestamp.
 * @returns {RunTracker} Tracker.
 */
export function trackRun(id: string, startedAt: string): RunTracker {
  const settled = new Map<number, MemberView>();
  const running = new Map<number, MemberView>();
  let confirmed = 0;

  /**
   * Run as now stand, members in plan order.
   *
   * @returns {RunProgress} Progress.
   */
  const progress = (): RunProgress => {
    const members = [...settled.values(), ...running.values()].sort(
      (a, b) => a.member - b.member,
    );
    const done = [...settled.values()].filter((m) => m.state === 'done').length;
    const failed = [...settled.values()].filter((m) => m.state === 'failed').length;
    return {
      id,
      startedAt,
      skipped: settled.size - done - failed,
      done,
      running: running.size,
      failed,
      confirmed,
      members,
    };
  };

  return {
    progress,
    apply: (event: DispatchEvent): RunProgress => {
      if (event.phase === 'started') {
        running.set(event.member, {
          member: event.member,
          key: event.key,
          state: 'running',
          level: null,
        });
        return progress();
      }
      running.delete(event.member);
      if (event.outcome !== undefined) {
        settled.set(event.member, {
          member: event.member,
          key: event.key,
          state: event.outcome.state,
          level: null,
          ...(event.outcome.state === 'failed' ? { note: failureNote(event.outcome) } : {}),
        });
        if (event.outcome.content !== undefined) {
          confirmed += 1;
        }
      }
      return progress();
    },
  };
}

/**
 * Map finished dispatch and its proofs to run progress. `running` is zero;
 * batch dispatch is done by the time it returns. A member whose proof failed
 * (declared file not produced, or holding open violations) is `failed` with
 * the reasons as its note. `confirmed` counts members with content in the
 * return that did not fail.
 *
 * @param {DispatchResult} result - Dispatch result.
 * @param {string} id - Run id.
 * @param {string} startedAt - Run start timestamp.
 * @param {readonly MemberProof[]} proofs - Per-member verdicts.
 * @returns {RunProgress} Run as console show it.
 */
export function toRunProgress(
  result: DispatchResult,
  id: string,
  startedAt: string,
  proofs: readonly MemberProof[],
): RunProgress {
  const failures = new Map(
    proofs.map((proof) => [proof.member, proofFailures(proof)] as const).filter(([, why]) => why.length > 0),
  );
  const members: MemberView[] = result.outcomes.map((outcome) => {
    const why = failures.get(outcome.member);
    return why === undefined
      ? { member: outcome.member, key: outcome.key, state: outcome.state, level: null }
      : { member: outcome.member, key: outcome.key, state: 'failed', level: null, note: why.join('; ') };
  });
  const done = members.filter((m) => m.state === 'done').length;
  return {
    id,
    startedAt,
    skipped: members.filter((m) => m.state !== 'done' && m.state !== 'failed').length,
    done,
    running: 0,
    failed: members.filter((m) => m.state === 'failed').length,
    confirmed: result.outcomes.filter((o) => o.content !== undefined && !failures.has(o.member)).length,
    members,
  };
}
