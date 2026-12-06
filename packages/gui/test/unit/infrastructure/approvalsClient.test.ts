/**
 * Approvals Client Tests
 *
 * @fileoverview Cover the approvals transport: the list, the request to the
 * operator's terminal, and every refusal.
 *
 * @module @paw/gui/test/unit/infrastructure/approvalsClient
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it, vi } from 'vitest';
import {
  APPROVALS_ASK_URL,
  APPROVALS_URL,
  createApprovalsClient,
} from '../../../src/infrastructure/approvalsClient.js';
import type { FetchLike } from '../../../src/infrastructure/snapshotSource.js';

/**
 * Transport that always answers the same.
 *
 * @param status - HTTP status.
 * @param json - Body reader.
 */
const answering = (status: number, json: () => Promise<unknown>) =>
  vi.fn<FetchLike>(async () => ({ ok: status < 300, status, json }));

describe('createApprovalsClient', () => {
  it('lists the records, and rejects when the daemon serves none', async () => {
    const fetchFn = answering(200, async () => [{ id: 'weak@1' }]);
    expect(await createApprovalsClient(fetchFn).list()).toEqual([{ id: 'weak@1' }]);
    expect(fetchFn).toHaveBeenCalledWith(APPROVALS_URL);
    await expect(createApprovalsClient(answering(404, async () => ({}))).list()).rejects.toThrow('404');
  });

  it('asks for one request, and carries a refusal', async () => {
    const fetchFn = answering(202, async () => ({ ok: true }));
    expect(await createApprovalsClient(fetchFn).ask('weak@1')).toBeNull();
    expect(fetchFn).toHaveBeenCalledWith(APPROVALS_ASK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"id":"weak@1"}',
    });
    expect(await createApprovalsClient(answering(409, async () => ({ reason: 'gone' }))).ask('x')).toBe('gone');
    expect(await createApprovalsClient(answering(405, () => Promise.reject(new Error('text')))).ask('x')).toBe('HTTP 405');
  });
});
