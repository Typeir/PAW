/**
 * PAW Gate Severity
 *
 * @fileoverview Which gate findings block. The ladder is `info`, `warning`,
 * `critical`. A finding's own severity wins over its gate's. `blockOn` in
 * `.paw/config.json` names the lowest severity that blocks; default `critical`.
 * Findings below it are recorded and nudge. `info` findings are not recorded.
 *
 * @module @paw/core/domain/gateSeverity
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { ConfigDocument } from './config.js';
import type { GateFinding, GateResult, GateSeverity, HealthReport } from './gate.js';

/**
 * Lowest severity that blocks when the config names none.
 */
export const DEFAULT_BLOCK_ON: GateSeverity = 'critical';

/**
 * Gate finding with its effective severity.
 *
 * @interface JudgedFinding
 * @property {string} gate - Id of the gate that found it.
 * @property {GateFinding} finding - The finding.
 * @property {boolean} blocks - Whether its severity reaches `blockOn`.
 */
export interface JudgedFinding {
  readonly gate: string;
  readonly finding: GateFinding;
  readonly blocks: boolean;
}

/**
 * Read the `blockOn` threshold.
 *
 * @param {ConfigDocument} config - The parsed config object.
 * @returns {{ ok: true; level: GateSeverity } | { ok: false; reason: string }} The threshold, or why the value is refused.
 */
export function readBlockOn(
  config: ConfigDocument,
):
  | { readonly ok: true; readonly level: GateSeverity }
  | { readonly ok: false; readonly reason: string } {
  const value = config.blockOn ?? DEFAULT_BLOCK_ON;
  return value === 'critical' || value === 'warning'
    ? { ok: true, level: value }
    : { ok: false, reason: 'blockOn must be "critical" or "warning"' };
}

/**
 * Findings of the failed gates that are worth recording, judged.
 *
 * @param {readonly GateResult[]} gates - Per-gate results.
 * @param {GateSeverity} blockOn - Lowest severity that blocks.
 * @returns {JudgedFinding[]} Critical and warning findings, in gate order.
 */
export function judgeFindings(
  gates: readonly GateResult[],
  blockOn: GateSeverity,
): JudgedFinding[] {
  return gates
    .filter((gate) => !gate.passed)
    .flatMap((gate) =>
      gate.findings.map((finding) => ({
        gate: gate.gate,
        finding,
        severity: finding.severity ?? gate.severity,
      })),
    )
    .filter(({ severity }) => severity !== 'info')
    .map(({ gate, finding, severity }) => ({
      gate,
      finding,
      blocks: severity === 'critical' || severity === blockOn,
    }));
}

/**
 * Judge the findings of a report by the threshold it ran with.
 *
 * @param {HealthReport} report - Gate run.
 * @returns {JudgedFinding[]} Critical and warning findings, in gate order.
 */
export function judgeReport(report: HealthReport): JudgedFinding[] {
  return judgeFindings(report.gates, report.blockOn);
}
