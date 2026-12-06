/**
 * PAW TUI Approvals
 *
 * @fileoverview Lines of the approvals action: the commits a gate refused, the
 * operator's approvals, and the question asked before one.
 *
 * @module @paw/tui/domain/approvals
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { APPROVALS_FILE, APPROVAL_MINUTES, describeApproval, type ApprovalView } from '@paw/core';

/**
 * Most records the panel lists.
 */
const RECORD_CAP = 10;

/**
 * Question the operator answers to approve a request.
 *
 * @param {ApprovalView} record - The request.
 * @returns {string} Prompt text.
 */
export function approvalQuestion(record: ApprovalView): string {
  return `let this one commit pass ${record.gate}? exactly this staged content, within ${APPROVAL_MINUTES} minutes`;
}

/**
 * Render the records, newest first.
 *
 * @param {readonly ApprovalView[]} records - Records, newest first.
 * @param {Date} now - Current time.
 * @returns {string[]} Panel lines.
 */
export function approvalLines(records: readonly ApprovalView[], now: Date): string[] {
  if (records.length === 0) {
    return ['no refused commit waits for approval, and none was approved'];
  }
  const open = records.filter(({ state }) => state === 'open').length;
  const hidden = records.length - RECORD_CAP;
  return [
    `${open} waiting · ${records.length - open} approved before`,
    ...records.slice(0, RECORD_CAP).flatMap((record) => ['', ...describeApproval(record, now)]),
    ...(hidden > 0 ? ['', `…and ${hidden} older in ${APPROVALS_FILE}`] : []),
  ];
}
