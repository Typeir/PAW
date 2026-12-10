/**
 * PAW Late Gates
 *
 * @fileoverview Runs the detached gates behind the hooks, one run at a time, and
 * records what they find as project-scoped nudges. A run covers the requested
 * files and every file that still has a late finding, so a finding fixed through
 * another file clears. Files requested while a run is going are left out of its
 * result and covered by the next run. A late row's rule starts with `<gate id>/`.
 *
 * @module @paw/core/application/lateGates
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { GATE_ERROR_RULE, type GateResult } from '../domain/gate.js';
import { DEFAULT_BLOCK_ON, judgeFindings } from '../domain/gateSeverity.js';
import type { Violation } from '../domain/violation.js';
import type { DetachedGates, StorePort } from '../ports/index.js';
import { gateViolation } from './recordedViolations.js';

/**
 * What late runs need.
 *
 * @interface LateGatesDeps
 * @property {StorePort} store - Violation store.
 * @property {DetachedGates} gates - The detached gates.
 * @property {(reason: string) => void} report - Receive why a gate or a run recorded nothing.
 */
export interface LateGatesDeps {
  readonly store: StorePort;
  readonly gates: DetachedGates;
  readonly report: (reason: string) => void;
}

/**
 * Queue in front of the detached gates.
 *
 * @interface LateGates
 * @property {(paths: readonly string[]) => void} request - Ask for a run over these project-relative paths; returns at once.
 * @property {() => Promise<(rule: string) => boolean>} lateRules - Test for the rules of the rows the detached gates own.
 */
export interface LateGates {
  request(paths: readonly string[]): void;
  lateRules(): Promise<(rule: string) => boolean>;
}

/**
 * Rule a late finding is stored under.
 *
 * @param {string} gate - Gate id.
 * @param {string} rule - Rule of the finding.
 * @returns {string} The rule, starting with `<gate id>/`.
 */
function lateRule(gate: string, rule: string): string {
  return rule.startsWith(`${gate}/`) ? rule : `${gate}/${rule}`;
}

/**
 * Unresolved late rows of some gates.
 *
 * @param {StorePort} store - Violation store.
 * @param {readonly string[]} gates - Gate ids.
 * @returns {Promise<Violation[]>} Project-scoped nudges whose rule belongs to one of the gates.
 */
async function lateRows(store: StorePort, gates: readonly string[]): Promise<Violation[]> {
  return (await store.unresolvedFor(null)).filter(
    ({ indirectFix, rule }) => indirectFix && gates.some((gate) => rule.startsWith(`${gate}/`)),
  );
}

/**
 * Replace the late rows of one gate on some files.
 *
 * @param {StorePort} store - Violation store.
 * @param {GateResult} result - Result of the gate.
 * @param {ReadonlySet<string>} files - Files the result is current for.
 * @returns {Promise<void>} Resolves once recorded.
 */
async function replaceLateRows(
  store: StorePort,
  result: GateResult,
  files: ReadonlySet<string>,
): Promise<void> {
  const old = (await lateRows(store, [result.gate])).filter((row) => files.has(row.filePath));
  const found = judgeFindings([result], DEFAULT_BLOCK_ON)
    .filter(({ finding }) => files.has(finding.file))
    .map((judged) => ({
      ...gateViolation({ ...judged, blocks: false }),
      rule: lateRule(result.gate, judged.finding.rule),
    }));
  await store.resolve(old.map((row) => row.id));
  await store.raise(found, null);
}

/**
 * Build the queue in front of the detached gates.
 *
 * @param {LateGatesDeps} deps - Store, gates, and where failures go.
 * @returns {LateGates} The queue.
 */
export function createLateGates({ store, gates, report }: LateGatesDeps): LateGates {
  const pending = new Set<string>();
  let running = false;

  const runOnce = async (): Promise<void> => {
    const requested = [...pending];
    pending.clear();
    const ids = await gates.detachedIds();
    if (ids.length === 0) {
      return;
    }
    const open = (await lateRows(store, ids)).map((row) => row.filePath);
    const files = [...new Set([...requested, ...open])];
    for (const result of (await gates.runDetached(files)).gates) {
      const failure = result.findings.find((finding) => finding.rule === GATE_ERROR_RULE);
      if (failure === undefined) {
        const current = new Set(files.filter((file) => !pending.has(file)));
        await replaceLateRows(store, result, current);
      } else {
        report(`gate ${result.gate} did not run: ${failure.message}`);
      }
    }
  };

  const drain = async (): Promise<void> => {
    running = true;
    while (pending.size > 0) {
      try {
        await runOnce();
      } catch (err: unknown) {
        report(`detached gates recorded nothing: ${String(err)}`);
      }
    }
    running = false;
  };

  return {
    request: (paths) => {
      paths.forEach((path) => pending.add(path));
      if (!running) {
        void drain();
      }
    },
    lateRules: async () => {
      const ids = await gates.detachedIds();
      return (rule) => ids.some((gate) => rule.startsWith(`${gate}/`));
    },
  };
}
