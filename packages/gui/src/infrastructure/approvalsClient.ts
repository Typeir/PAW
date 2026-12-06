/**
 * PAW Console Approvals Client
 *
 * @fileoverview Transport of the Gates view: `GET /api/approvals` lists refused
 * commits and approvals, `POST /api/approvals/ask` puts one before the operator's
 * terminal. Nothing here approves.
 *
 * @module @paw/gui/infrastructure/approvalsClient
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { ApprovalView } from '@paw/core';
import type { FetchLike } from './snapshotSource.js';

/**
 * Daemon approvals read endpoint.
 */
export const APPROVALS_URL = '/api/approvals';

/**
 * Daemon endpoint that asks the operator's terminal.
 */
export const APPROVALS_ASK_URL = '/api/approvals/ask';

/**
 * Approval reads and the one request.
 *
 * @interface ApprovalsClient
 * @property {() => Promise<readonly ApprovalView[]>} list - Records, newest first; rejects when the daemon serves none.
 * @property {(id: string) => Promise<string | null>} ask - Ask the operator's terminal; null once it asks, else why not.
 */
export interface ApprovalsClient {
  list(): Promise<readonly ApprovalView[]>;
  ask(id: string): Promise<string | null>;
}

/**
 * Build approvals client over authenticated transport.
 *
 * @param {FetchLike} fetchFn - Authenticated transport.
 * @returns {ApprovalsClient} The client.
 */
export function createApprovalsClient(fetchFn: FetchLike): ApprovalsClient {
  return {
    async list() {
      const response = await fetchFn(APPROVALS_URL);
      if (!response.ok) {
        throw new Error(`PAW console: ${APPROVALS_URL} responded ${response.status}`);
      }
      return (await response.json()) as readonly ApprovalView[];
    },
    async ask(id) {
      const response = await fetchFn(APPROVALS_ASK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (response.ok) {
        return null;
      }
      const body = (await response.json().catch(() => ({}))) as { reason?: unknown };
      return typeof body.reason === 'string' ? body.reason : `HTTP ${response.status}`;
    },
  };
}
