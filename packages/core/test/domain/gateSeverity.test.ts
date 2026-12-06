/**
 * PAW Gate Severity Tests
 *
 * @fileoverview Cover the `blockOn` reader and the judgement of findings: own
 * severity over gate severity, threshold, `info` and passed gates left out.
 *
 * @module @paw/core/test/domain/gateSeverity
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { judgeFindings, judgeReport, readBlockOn } from '../../src/domain/gateSeverity.js';
import type { GateFinding, GateResult } from '../../src/index.js';
import { report } from '../support/violations.js';

/**
 * Failed gate result.
 *
 * @param {GateResult['severity']} severity - Severity of the result.
 * @param {GateFinding['severity'][]} findings - Own severity of each finding.
 * @returns {GateResult} The result.
 */
const failed = (
  severity: GateResult['severity'],
  findings: GateFinding['severity'][],
): GateResult => ({
  gate: 'g',
  passed: false,
  severity,
  findings: findings.map((own) => ({ file: 'a.ts', rule: 'r', message: 'm', severity: own })),
  stats: { filesChecked: 1, findingsCount: findings.length, durationMs: 0 },
});

/**
 * Whether each judged finding blocks.
 *
 * @param {GateResult} gate - Gate result.
 * @param {'critical' | 'warning'} blockOn - Threshold.
 * @returns {boolean[]} One entry per recorded finding.
 */
const blocks = (gate: GateResult, blockOn: 'critical' | 'warning'): boolean[] =>
  judgeFindings([gate], blockOn).map((judged) => judged.blocks);

describe('readBlockOn', () => {
  it('defaults to critical and follows the value', () => {
    expect(readBlockOn({})).toEqual({ ok: true, level: 'critical' });
    expect(readBlockOn({ blockOn: 'critical' })).toEqual({ ok: true, level: 'critical' });
    expect(readBlockOn({ blockOn: 'warning' })).toEqual({ ok: true, level: 'warning' });
  });

  it('refuses anything else', () => {
    const refused = { ok: false, reason: 'blockOn must be "critical" or "warning"' };
    expect(readBlockOn({ blockOn: 'info' })).toEqual(refused);
    expect(readBlockOn({ blockOn: true })).toEqual(refused);
  });
});

describe('judgeFindings', () => {
  it('lets a finding override its gate in both directions', () => {
    expect(blocks(failed('critical', [undefined, 'warning']), 'critical')).toEqual([true, false]);
    expect(blocks(failed('warning', [undefined, 'critical']), 'critical')).toEqual([false, true]);
  });

  it('blocks warnings too when the threshold is warning', () => {
    expect(blocks(failed('critical', [undefined, 'warning']), 'warning')).toEqual([true, true]);
    expect(blocks(failed('warning', [undefined]), 'warning')).toEqual([true]);
  });

  it('leaves out info findings and gates that passed', () => {
    expect(blocks(failed('info', [undefined, 'warning']), 'warning')).toEqual([true]);
    expect(judgeFindings([{ ...failed('critical', [undefined]), passed: true }], 'critical')).toEqual([]);
  });
});

describe('judgeReport', () => {
  it('uses the threshold of the report', () => {
    const found: GateFinding = { file: 'a.ts', rule: 'r', message: 'm', severity: 'warning' };
    expect(judgeReport(report([found]))).toEqual([{ gate: 'g', finding: found, blocks: false }]);
    expect(judgeReport({ ...report([found]), blockOn: 'warning' })[0].blocks).toBe(true);
  });
});
