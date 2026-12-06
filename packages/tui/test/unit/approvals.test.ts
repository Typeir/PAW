/**
 * PAW TUI Approvals Tests
 *
 * @fileoverview Cover the approvals panel and the question before an approval.
 *
 * @module @paw/tui/test/unit/approvals
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { ApprovalView } from '@paw/core';
import { describe, expect, it } from 'vitest';
import { approvalLines, approvalQuestion } from '../../src/domain/approvals.js';

const NOW = new Date('2026-12-06T10:00:00.000Z');

const record = (over: Partial<ApprovalView> = {}): ApprovalView => ({
  id: 'weak@1',
  gate: 'weak',
  tree: 'a'.repeat(40),
  head: 'h',
  findings: [{ file: 'a.test.ts', rule: 'skip', message: 'skipped' }],
  requestedAt: 'T',
  state: 'open',
  ...over,
});

describe('approvalQuestion', () => {
  it('says what the answer covers', () => {
    expect(approvalQuestion(record())).toBe(
      'let this one commit pass weak? exactly this staged content, within 15 minutes',
    );
  });
});

describe('approvalLines', () => {
  it('says when there is nothing', () => {
    expect(approvalLines([], NOW)).toEqual(['no refused commit waits for approval, and none was approved']);
  });

  it('counts the records and lists each', () => {
    const lines = approvalLines([record(), record({ state: 'used', approvedAt: 'A', expiresAt: 'E', usedAt: 'U' })], NOW);
    expect(lines[0]).toBe('1 waiting · 1 approved before');
    expect(lines).toContain('  a.test.ts  skip: skipped');
    expect(lines).toContain('  refused T · approved A until E · used U');
  });

  it('caps the list', () => {
    expect(approvalLines(Array.from({ length: 12 }, () => record()), NOW).at(-1)).toBe(
      '…and 2 older in .paw/approvals.json',
    );
  });
});
