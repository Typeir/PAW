/**
 * PAW Recorded Violations
 *
 * @fileoverview Keep stored violations in step with the files. `tool.post`
 * replaces the rows of the files it gated; `tool.pre` rechecks the files that
 * would deny a tool, so a file fixed or deleted outside a session stops blocking.
 *
 * @module @paw/core/application/recordedViolations
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { GATE_ERROR_RULE, type GateFinding, type HealthReport } from '../domain/gate.js';
import { directlyViolatedFiles, type Violation } from '../domain/violation.js';
import type { GateRunner, StorePort } from '../ports/index.js';

/**
 * Findings of failed critical gates.
 *
 * @param {HealthReport} report - Gate run.
 * @returns {GateFinding[]} Findings to record.
 */
export function criticalFindings(report: HealthReport): GateFinding[] {
  return report.gates
    .filter((gate) => !gate.passed && gate.severity === 'critical')
    .flatMap((gate) => gate.findings);
}

/**
 * Gate finding as an unrecorded violation.
 *
 * @param {GateFinding} finding - Gate finding.
 * @returns {Violation} Violation to raise; the store assigns the id.
 */
export function gateViolation(finding: GateFinding): Violation {
  return {
    id: 0,
    filePath: finding.file,
    rule: finding.rule,
    message: finding.message,
    indirectFix: finding.indirectFix ?? false,
  };
}

/**
 * Replace the recorded violations of files: the session's, the project's, and
 * escalated ones of any session. A file with a direct project-scoped violation
 * keeps project scope. The rest belongs to the session, escalated when the file
 * had a direct escalated violation. Other rows of other sessions are left alone.
 *
 * @param {StorePort} store - Violation store.
 * @param {string | null} sessionId - Session that saw the files.
 * @param {readonly string[]} paths - Files whose rows are cleared.
 * @param {readonly Violation[]} current - Violations to record.
 * @returns {Promise<void>} Resolves once recorded.
 */
export async function replaceViolations(
  store: StorePort,
  sessionId: string | null,
  paths: readonly string[],
  current: readonly Violation[],
): Promise<void> {
  const projectFiles = directlyViolatedFiles(await store.unresolvedFor(null));
  const sharedFiles = directlyViolatedFiles(await store.unresolvedFor(null, true));
  for (const scope of new Set([sessionId, null])) {
    for (const path of paths) {
      await store.resolveForFile(path, scope);
    }
  }
  const project = current.filter((violation) => projectFiles.has(violation.filePath));
  const own = current.filter((violation) => !sharedFiles.has(violation.filePath));
  const escalated = current.filter(
    ({ filePath }) => sharedFiles.has(filePath) && !projectFiles.has(filePath),
  );
  if (project.length > 0) {
    await store.raise(project, null);
  }
  if (escalated.length > 0) {
    await store.raise(escalated, sessionId, true);
  }
  if (own.length > 0) {
    await store.raise(own, sessionId);
  }
}

/**
 * Run the gates again on every directly violated file and clear the files that
 * no longer have a direct finding. A gate that throws proves nothing, so the
 * rows stay.
 *
 * @param {StorePort} store - Violation store.
 * @param {GateRunner} gates - Project gates.
 * @param {string | null} sessionId - Session the violations apply to.
 * @param {readonly Violation[]} violations - Unresolved violations in scope.
 * @returns {Promise<boolean>} True when at least one file was cleared.
 */
export async function recheckViolations(
  store: StorePort,
  gates: GateRunner,
  sessionId: string | null,
  violations: readonly Violation[],
): Promise<boolean> {
  const files = [...directlyViolatedFiles(violations)];
  const findings = criticalFindings(await gates.runForFiles(files));
  if (findings.some((finding) => finding.rule === GATE_ERROR_RULE)) {
    return false;
  }
  const current = findings.map(gateViolation);
  const stillViolated = directlyViolatedFiles(current);
  const fixed = new Set(files.filter((file) => !stillViolated.has(file)));
  if (fixed.size === 0) {
    return false;
  }
  await replaceViolations(
    store,
    sessionId,
    [...fixed],
    current.filter((violation) => fixed.has(violation.filePath)),
  );
  return true;
}
