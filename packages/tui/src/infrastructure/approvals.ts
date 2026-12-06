/**
 * PAW TUI Approvals Action
 *
 * @fileoverview Lets the operator approve one refused commit. Only an answer to
 * the prompt approves; batch mode has no prompt and lists the records.
 *
 * @module @paw/tui/infrastructure/approvals
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { confirm, isCancel, note, select } from '@clack/prompts';
import { createNodeCommitApprovals } from '@paw/adapters';
import { APPROVAL_MINUTES, describeApproval } from '@paw/core';
import { approvalLines, approvalQuestion } from '../domain/approvals.js';

/**
 * Value the picker gives the entry that only lists.
 */
const VIEW = '(view)';

/**
 * Run the approvals action.
 *
 * @param {string} root - Repository root.
 * @param {boolean} interactive - Whether prompts may open.
 * @returns {Promise<string[]>} Lines to print.
 */
export async function approvalsAction(root: string, interactive: boolean): Promise<string[]> {
  const approvals = createNodeCommitApprovals(root);
  const records = await approvals.list();
  const open = records.filter(({ state }) => state === 'open');
  if (!interactive || open.length === 0) {
    return approvalLines(records, new Date());
  }
  const picked = await select({
    message: 'refused commits — approve one?',
    options: [
      ...open.map((record) => ({
        value: record.id,
        label: record.gate,
        hint: `${record.findings.length} finding(s), refused ${record.requestedAt}`,
      })),
      { value: VIEW, label: 'just show them' },
    ],
  });
  const request = open.find(({ id }) => id === picked);
  if (isCancel(picked) || request === undefined) {
    return approvalLines(records, new Date());
  }
  note(describeApproval(request, new Date()).join('\n'), 'request');
  const answer = await confirm({ message: approvalQuestion(request), initialValue: false });
  if (isCancel(answer) || !answer) {
    return ['not approved'];
  }
  const result = await approvals.approve(request.id);
  return result.ok
    ? [`approved until ${result.approval.expiresAt}: commit again within ${APPROVAL_MINUTES} minutes`]
    : [`not approved: ${result.reason}`];
}
