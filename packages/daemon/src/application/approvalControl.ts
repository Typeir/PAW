/**
 * PAW Approval Control Port
 *
 * @fileoverview Console verb that puts a refused commit before the operator. It
 * approves nothing: the answer comes from the terminal that runs the daemon.
 *
 * @module @paw/daemon/approvalControl
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { CommitApproval, CommitApprovals } from '@paw/core';
import type { ControlPort, ControlResult } from '../domain/control.js';

/**
 * Build a refusal.
 *
 * @param {number} status - HTTP status.
 * @param {string} reason - Refusal reason.
 * @returns {ControlResult} The result.
 */
function refuse(status: number, reason: string): ControlResult {
  return { status, body: { ok: false, reason } };
}

/**
 * Control port a console exposes over commit approvals unless `--read-only`: ask
 * the operator about one request at a time.
 *
 * @param {Pick<CommitApprovals, 'list'>} approvals - Approvals of the served repository.
 * @param {(request: CommitApproval) => Promise<void>} ask - Ask the operator's terminal; settles once answered.
 * @returns {ControlPort} Registered writes.
 */
export function approvalControl(
  approvals: Pick<CommitApprovals, 'list'>,
  ask: (request: CommitApproval) => Promise<void>,
): ControlPort {
  const asking = new Set<string>();
  return {
    handlers: {
      'POST /api/approvals/ask': async ({ body }) => {
        const { id } = body;
        if (typeof id !== 'string') {
          return refuse(422, 'id is required');
        }
        const request = (await approvals.list()).find((row) => row.id === id && row.state === 'open');
        if (request === undefined) {
          return refuse(409, 'this request is no longer open');
        }
        if (asking.has(id)) {
          return refuse(409, 'this request already waits in the terminal that runs paw ui');
        }
        asking.add(id);
        const done = (): void => void asking.delete(id);
        ask(request).then(done, done);
        return { status: 202, body: { ok: true } };
      },
    },
  };
}
