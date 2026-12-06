/**
 * PAW Approval Control Tests
 *
 * @fileoverview Cover the console's only approval verb: it asks the operator's
 * terminal about an open request, once at a time, and approves nothing.
 *
 * @module @paw/daemon/test/approvalControl
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { ApprovalView } from '@paw/core';
import { describe, expect, it } from 'vitest';
import { approvalControl } from '../src/application/approvalControl.js';

const rows = [
  { id: 'weak@1', gate: 'weak', state: 'open' },
  { id: 'weak@0', gate: 'weak', state: 'used' },
] as ApprovalView[];

describe('approvalControl', () => {
  it('registers one verb, which asks and does not approve', async () => {
    const asked: string[] = [];
    let answer = (): void => undefined;
    const { handlers } = approvalControl({ list: async () => rows }, (request) => {
      asked.push(request.id);
      return new Promise((resolve) => {
        answer = resolve;
      });
    });
    expect(Object.keys(handlers)).toEqual(['POST /api/approvals/ask']);
    const ask = async (id: unknown) => (await handlers['POST /api/approvals/ask']({ body: { id }, query: undefined })).status;
    expect(await ask(7)).toBe(422);
    expect(await ask('weak@0')).toBe(409);
    expect(await ask('weak@1')).toBe(202);
    expect(await ask('weak@1')).toBe(409);
    answer();
    await Promise.resolve();
    expect(await ask('weak@1')).toBe(202);
    expect(asked).toEqual(['weak@1', 'weak@1']);
  });
});
