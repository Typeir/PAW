/**
 * PAW CLI Approval Text
 *
 * @fileoverview What a commit run says about approvals: how the operator lets a
 * refused commit through, what an agent does instead, and which approval a commit used.
 *
 * @module @paw/cli/domain/approvalText
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { APPROVALS_FILE, APPROVAL_MINUTES, type CommitSettlement } from '@paw/core';

/**
 * Lines to print after a commit run's report.
 *
 * @param {CommitSettlement} settled - Requests and uses the run recorded.
 * @returns {string[]} Terminal lines; none when the run touched no approval.
 */
export function approvalLines({ asked, used }: CommitSettlement): string[] {
  const named = (records: CommitSettlement['asked']): string =>
    records.map(({ gate }) => gate).join(', ');
  return [
    ...(used.length > 0 ? [`  approved by the operator for this commit: ${named(used)} · ${APPROVALS_FILE}`] : []),
    ...(asked.length > 0
      ? [
          `  ${named(asked)}: the user can approve this commit, exactly as staged, once.`,
          `    User: run \`paw tui\` in your terminal and choose approvals (or open Gates in the \`paw ui\` console), then commit again within ${APPROVAL_MINUTES} minutes.`,
          '    Agent: do not work around the gate. Keep the change staged and ask the user to approve it, or undo it.',
        ]
      : []),
  ];
}
