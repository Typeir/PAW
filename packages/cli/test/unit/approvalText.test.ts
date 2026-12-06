/**
 * PAW CLI Approval Text Tests
 *
 * @fileoverview Cover what a commit run says about a refusal, a use, and neither.
 *
 * @module @paw/cli/test/unit/approvalText
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { CommitApproval } from '@paw/core';
import { describe, expect, it } from 'vitest';
import { approvalLines } from '../../src/domain/approvalText.js';

const record = { gate: 'weak' } as CommitApproval;

describe('approvalLines', () => {
  it('tells the user where to approve, and an agent to ask', () => {
    const text = approvalLines({ asked: [record], used: [] }).join('\n');
    expect(text).toContain('weak: the user can approve this commit');
    expect(text).toContain('`paw tui`');
    expect(text).toContain('within 15 minutes');
    expect(text).toMatch(/Agent: .*ask the user/);
  });

  it('names the approval a commit used', () => {
    expect(approvalLines({ asked: [], used: [record] })).toEqual([
      '  approved by the operator for this commit: weak · .paw/approvals.json',
    ]);
  });

  it('says nothing otherwise', () => {
    expect(approvalLines({ asked: [], used: [] })).toEqual([]);
  });
});
