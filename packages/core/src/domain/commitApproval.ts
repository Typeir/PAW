/**
 * PAW Commit Approval
 *
 * @fileoverview Requests to let one refused commit through, and the operator's
 * approvals of them. An approval covers one gate and one staged content, for
 * {@link APPROVAL_MINUTES} minutes. Only a gate that declares `approvable` and
 * `noDirectives` qualifies; the secrets gate and a gate that threw never do.
 *
 * @module @paw/core/domain/commitApproval
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import {
  GATE_ERROR_RULE,
  SECRETS_GATE_ID,
  type GateFinding,
  type GateResult,
  type QualityGate,
} from './gate.js';
import { judgeFindings } from './gateSeverity.js';

/**
 * Repo-relative path of the requests and approvals.
 */
export const APPROVALS_FILE = '.paw/approvals.json';

/**
 * Minutes an approval stays in force.
 */
export const APPROVAL_MINUTES = 15;

/**
 * Most findings {@link describeApproval} lists.
 */
const MAX_FINDINGS = 20;

/**
 * Content a commit would record.
 *
 * @interface StagedContent
 * @property {string} tree - Hash of the tree the index holds.
 * @property {string} head - Hash of the commit it is compared with; empty before the first commit.
 */
export interface StagedContent {
  readonly tree: string;
  readonly head: string;
}

/**
 * One refused commit of one gate, and what became of it. Times are ISO 8601.
 *
 * @interface CommitApproval
 * @property {string} id - Unique id.
 * @property {string} gate - Gate that refused.
 * @property {readonly GateFinding[]} findings - What it found.
 * @property {string} requestedAt - When the commit was refused.
 * @property {string} [approvedAt] - When the operator approved it.
 * @property {string} [expiresAt] - When the approval ends.
 * @property {string} [usedAt] - When the gates last let a commit through with it.
 */
export interface CommitApproval extends StagedContent {
  readonly id: string;
  readonly gate: string;
  readonly findings: readonly GateFinding[];
  readonly requestedAt: string;
  readonly approvedAt?: string;
  readonly expiresAt?: string;
  readonly usedAt?: string;
}

/**
 * Where a request stands.
 */
export type ApprovalState = 'open' | 'approved' | 'used' | 'expired';

/**
 * Outcome of approving a request.
 */
export type ApprovalEdit =
  | { readonly ok: true; readonly records: readonly CommitApproval[]; readonly approval: CommitApproval }
  | { readonly ok: false; readonly reason: string };

/**
 * Whether an approval has been given and has not ended.
 *
 * @param {CommitApproval} record - The record.
 * @param {Date} now - Current time.
 * @returns {boolean} True while it is in force, used or not.
 */
export function isInForce(record: CommitApproval, now: Date): boolean {
  return record.expiresAt !== undefined && now.getTime() < Date.parse(record.expiresAt);
}

/**
 * Where a request stands.
 *
 * @param {CommitApproval} record - The record.
 * @param {Date} now - Current time.
 * @returns {ApprovalState} Its state.
 */
export function approvalState(record: CommitApproval, now: Date): ApprovalState {
  if (record.approvedAt === undefined) {
    return 'open';
  }
  if (record.usedAt !== undefined) {
    return 'used';
  }
  return isInForce(record, now) ? 'approved' : 'expired';
}

/**
 * Whether two contents are the same.
 *
 * @param {StagedContent} a - One content.
 * @param {StagedContent} b - Other content.
 * @returns {boolean} True when tree and head are equal.
 */
export function isSameContent(a: StagedContent, b: StagedContent): boolean {
  return a.tree === b.tree && a.head === b.head;
}

/**
 * Mark a result of a commit run that can be approved, and pass it when it is.
 *
 * @param {QualityGate} gate - Gate that ran.
 * @param {GateResult} result - Its result.
 * @param {ReadonlySet<string>} approved - Ids of the gates approved for the staged content.
 * @returns {GateResult} The result itself when the gate cannot be approved.
 */
export function withApproval(
  gate: QualityGate,
  result: GateResult,
  approved: ReadonlySet<string>,
): GateResult {
  const qualifies =
    gate.approvable === true &&
    gate.noDirectives === true &&
    gate.id !== SECRETS_GATE_ID &&
    result.findings.every(({ rule }) => rule !== GATE_ERROR_RULE);
  if (!qualifies) {
    return result;
  }
  return !result.passed && approved.has(gate.id)
    ? { ...result, passed: true, findings: [], approvable: true, approved: true }
    : { ...result, approvable: true };
}

/**
 * Replace the open requests of the gates that ran with the refusals of this run.
 * Only a result with a critical finding is a refusal. A request for the same
 * content and findings stays as it is.
 *
 * @param {readonly CommitApproval[]} records - Current records.
 * @param {readonly GateResult[]} results - Results of a commit run.
 * @param {StagedContent} staged - Content of that commit.
 * @param {Date} now - Current time.
 * @returns {readonly CommitApproval[]} New records.
 */
export function withRequests(
  records: readonly CommitApproval[],
  results: readonly GateResult[],
  staged: StagedContent,
  now: Date,
): readonly CommitApproval[] {
  const judged = results.filter((result) => result.approvable);
  const refused = judged.filter((result) =>
    judgeFindings([result], 'critical').some(({ blocks }) => blocks),
  );
  const isOpenFor = (record: CommitApproval, { gate, findings }: GateResult): boolean =>
    record.approvedAt === undefined &&
    record.gate === gate &&
    isSameContent(record, staged) &&
    JSON.stringify(record.findings) === JSON.stringify(findings);
  const kept = records.filter(
    (record) =>
      record.approvedAt !== undefined ||
      judged.every(({ gate }) => gate !== record.gate) ||
      refused.some((result) => isOpenFor(record, result)),
  );
  const requestedAt = now.toISOString();
  const added = refused
    .filter((result) => !kept.some((record) => isOpenFor(record, result)))
    .map(({ gate, findings }) => ({
      id: `${gate}@${requestedAt}`,
      gate,
      tree: staged.tree,
      head: staged.head,
      findings,
      requestedAt,
    }));
  return [...kept, ...added];
}

/**
 * Approve an open request.
 *
 * @param {readonly CommitApproval[]} records - Current records.
 * @param {string} id - Request to approve.
 * @param {Date} now - Current time.
 * @returns {ApprovalEdit} New records and the approval, or why it is refused.
 */
export function approveRequest(
  records: readonly CommitApproval[],
  id: string,
  now: Date,
): ApprovalEdit {
  const request = records.find((record) => record.id === id && record.approvedAt === undefined);
  if (request === undefined) {
    return { ok: false, reason: 'this request is no longer open' };
  }
  const approval = {
    ...request,
    approvedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + APPROVAL_MINUTES * 60_000).toISOString(),
  };
  return {
    ok: true,
    records: records.map((record) => (record === request ? approval : record)),
    approval,
  };
}

/**
 * Text without control characters, so a file name cannot move the cursor.
 *
 * @param {string} text - Text from a finding.
 * @returns {string} Text with each control and direction character as `?`.
 */
function plain(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');
}

/**
 * What a request asks for, for a terminal.
 *
 * @param {CommitApproval} record - The record.
 * @param {Date} now - Current time.
 * @returns {string[]} State, times, then one line per finding.
 */
export function describeApproval(record: CommitApproval, now: Date): string[] {
  const hidden = record.findings.length - MAX_FINDINGS;
  const times = [
    `refused ${record.requestedAt}`,
    ...(record.approvedAt === undefined ? [] : [`approved ${record.approvedAt} until ${record.expiresAt}`]),
    ...(record.usedAt === undefined ? [] : [`used ${record.usedAt}`]),
  ];
  return [
    `${plain(record.gate)} · ${approvalState(record, now)} · ${record.findings.length} finding(s) · content ${record.tree.slice(0, 12)}`,
    `  ${times.join(' · ')}`,
    ...record.findings.slice(0, MAX_FINDINGS).map(({ file, line, rule, message }) => {
      const at = line === undefined ? file : `${file}:${line}`;
      return `  ${plain(at)}  ${plain(rule)}: ${plain(message)}`;
    }),
    ...(hidden > 0 ? [`  …and ${hidden} more`] : []),
  ];
}
