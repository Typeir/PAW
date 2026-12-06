/**
 * PAW CLI — commit approval prompt
 *
 * @fileoverview Asks the terminal that runs `paw ui` to let one refused commit
 * through. The console can only ask for the question. Piped input does not count
 * as the operator.
 *
 * @module @paw/cli/infrastructure/approveCommit
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { APPROVAL_MINUTES, describeApproval, type CommitApproval, type CommitApprovals } from '@paw/core';
import { askOperator } from './askOperator.js';

/**
 * Ask the operator about a request and act on the answer.
 *
 * @param {CommitApproval} request - Refused commit the console named.
 * @param {CommitApprovals} approvals - Approvals of the served repository.
 * @returns {Promise<void>} Settles once answered.
 */
export async function approveCommit(
  request: CommitApproval,
  approvals: CommitApprovals,
): Promise<void> {
  if (!process.stdin.isTTY) {
    process.stdout.write(
      `commit not approved for ${request.gate}: run paw ui in a terminal, or use paw tui
`,
    );
    return;
  }
  const answer = await askOperator(
    `\nconsole asks to let one commit pass ${request.gate}\n${describeApproval(request, new Date()).join('\n')}\n` +
      `covers exactly this staged content, once, within ${APPROVAL_MINUTES} minutes\n` +
      'type y to approve · anything else refuses\n',
  );
  if (answer.trim().toLowerCase() !== 'y') {
    process.stdout.write(`commit not approved for ${request.gate}\n`);
    return;
  }
  const result = await approvals.approve(request.id);
  process.stdout.write(
    result.ok
      ? `commit approved for ${request.gate} until ${result.approval.expiresAt} · commit again\n`
      : `commit not approved for ${request.gate}: ${result.reason}\n`,
  );
}
