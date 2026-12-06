/**
 * PAW Check-Tool Use-Case
 *
 * @fileoverview Join {@link StorePort} with pure enforcement decision. Fetch
 * unresolved violations for session, hand to `decidePreToolUse`, return verdict.
 * Hold only sequencing. Rule live in domain, I/O behind port. Hook client or
 * daemon call it.
 *
 * @module @paw/core/application/checkTool
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { decidePreToolUse, type Decision } from '../domain/enforcement.js';
import type { Violation } from '../domain/violation.js';
import type { GateRunner, StorePort } from '../ports/index.js';
import type { LateGates } from './lateGates.js';
import { recheckViolations } from './recordedViolations.js';

/**
 * A request to check whether tool run — all decision need except violations.
 * Use-case fetch violations itself.
 *
 * @interface CheckToolRequest
 * @property {string | null} sessionId - Session whose violations apply.
 * @property {string} toolName - Tool about to run.
 * @property {readonly string[]} targetPaths - Project-relative paths tool would touch.
 * @property {string | null} envMatch - Detect secret/`.env` path, or null when clean.
 * @property {ReadonlySet<string>} exemptTools - Read-only tools never blocked by violations.
 * @property {(path: string) => boolean} isIgnored - Say if path pawignored.
 */
export interface CheckToolRequest {
  readonly sessionId: string | null;
  readonly toolName: string;
  readonly targetPaths: readonly string[];
  readonly envMatch: string | null;
  readonly exemptTools: ReadonlySet<string>;
  readonly isIgnored: (path: string) => boolean;
}

/**
 * What the check reads.
 *
 * @interface CheckToolDeps
 * @property {StorePort} store - Store to query for unresolved violations.
 * @property {GateRunner} [gates] - Project gates, to recheck violated files before a deny; omit to trust the store.
 * @property {LateGates} [late] - Detached gates, to run again on files the recheck cleared; omit for none.
 * @property {() => Promise<boolean>} [escalates] - Whether escalated violations of other sessions apply; omit for never.
 * @property {(paths: readonly string[]) => Promise<readonly string[]>} [findProtected] - Protected ones among the targets; omit to protect nothing.
 */
export interface CheckToolDeps {
  readonly store: StorePort;
  readonly gates?: GateRunner;
  readonly late?: LateGates;
  readonly escalates?: () => Promise<boolean>;
  readonly findProtected?: (paths: readonly string[]) => Promise<readonly string[]>;
}

/**
 * Unresolved violations that apply to a session. The escalation switch is read
 * only when another session's escalated violation depends on it.
 *
 * @param {CheckToolDeps} deps - Store and escalation switch.
 * @param {string | null} sessionId - Session about to run a tool.
 * @returns {Promise<readonly Violation[]>} Violations in scope.
 */
async function violationsInScope(
  deps: CheckToolDeps,
  sessionId: string | null,
): Promise<readonly Violation[]> {
  const own = await deps.store.unresolvedFor(sessionId);
  const shared = await deps.store.unresolvedFor(sessionId, true);
  if (shared.length === own.length || deps.escalates === undefined) {
    return own;
  }
  return (await deps.escalates()) ? shared : own;
}

/**
 * Decide whether tool run. Look up protected targets unless the tool is
 * read-only, then fetch session violations. Before a deny over violations,
 * recheck the violated files and decide again when one cleared.
 * Indirect-fix violation on pawignored file not count.
 *
 * @param {CheckToolDeps} deps - Store, gates, escalation switch, and protected-path lookup.
 * @param {CheckToolRequest} req - Request.
 * @returns {Promise<Decision>} Allow/deny decision.
 */
export async function checkTool(
  deps: CheckToolDeps,
  req: CheckToolRequest,
): Promise<Decision> {
  const protectedPaths =
    deps.findProtected === undefined || req.exemptTools.has(req.toolName)
      ? []
      : await deps.findProtected(req.targetPaths);
  const decide = (violations: readonly Violation[]): Decision =>
    decidePreToolUse({
      toolName: req.toolName,
      targetPaths: req.targetPaths,
      envMatch: req.envMatch,
      exemptTools: req.exemptTools,
      protectedPaths,
      ignoredPaths: new Set(req.targetPaths.filter((path) => req.isIgnored(path))),
      violations: violations.filter((v) => !v.indirectFix || !req.isIgnored(v.filePath)),
    });
  const overViolations = req.envMatch === null && protectedPaths.length === 0;
  const violations = await violationsInScope(deps, req.sessionId);
  const decision = decide(violations);
  if (decision.kind !== 'deny' || !overViolations || deps.gates === undefined) {
    return decision;
  }
  const cleared = await recheckViolations(deps.store, deps.gates, req.sessionId, violations);
  if (cleared.length === 0) {
    return decision;
  }
  deps.late?.request(cleared);
  return decide(await violationsInScope(deps, req.sessionId));
}
