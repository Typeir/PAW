/**
 * PAW Post-Tool Detector
 *
 * @fileoverview `tool.post` half of enforcement loop. Detector feed pre-tool
 * decision. Run project gates against files tool just changed, clear each file
 * stale violations, record fresh ones, return `block` when one of them blocks.
 * `decidePreToolUse` consume that record on next `tool.pre`. Port from legacy
 * `postToolUse` hook, wired to {@link GateRunner} and {@link StorePort}.
 *
 * @module @paw/core/application/checkEdit
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { ToolPostEvent, PawResponse } from '../domain/event.js';
import type { GateFinding } from '../domain/gate.js';
import { judgeReport } from '../domain/gateSeverity.js';
import type { GateRunner, RelatedFiles, StorePort } from '../ports/index.js';
import { truncate } from '../domain/violation.js';
import type { LateGates } from './lateGates.js';
import { gateViolation, replaceViolations } from './recordedViolations.js';
import { clearRelated, openRelatedFiles } from './relatedViolations.js';

const MAX_RULE_LINES = 12;
const MAX_MESSAGE = 160;

/**
 * Detector need these.
 *
 * @interface CheckEditDeps
 * @property {StorePort} store - Clear violation there, record there.
 * @property {GateRunner} gates - Run project gates against edited files.
 * @property {LateGates} [late] - Detached gates, to run on the same files after the response; omit for none.
 * @property {RelatedFiles} [related] - Gates' related-file rules, to clear rows an edit fixed in another file; omit for none.
 */
export interface CheckEditDeps {
  readonly store: StorePort;
  readonly gates: GateRunner;
  readonly late?: LateGates;
  readonly related?: RelatedFiles;
}

/**
 * Clip message; add ellipsis when pass max.
 *
 * @param {string} text - Finding message.
 * @returns {string} Message clipped, ellipsis when long.
 */
function clip(text: string): string {
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE - 1)}…` : text;
}

/**
 * Build block reason, one line per rule: count + sample. Capped both ways
 * (rule lines, total length).
 *
 * @param {readonly GateFinding[]} findings - Blocking findings.
 * @returns {string} Bounded per-rule block reason.
 */
function formatFindings(findings: readonly GateFinding[]): string {
  const byRule = new Map<string, GateFinding[]>();
  for (const f of findings) {
    const group = byRule.get(f.rule);
    if (group) {
      group.push(f);
    } else {
      byRule.set(f.rule, [f]);
    }
  }
  const rules = [...byRule.entries()];
  const lines = rules.slice(0, MAX_RULE_LINES).map(([rule, group]) => {
    const first = group[0];
    const at = `${first.file}${first.line !== undefined ? `:${first.line}` : ''}`;
    return group.length > 1
      ? `- ${rule} ×${group.length}: ${clip(first.message)} (e.g. ${at})`
      : `- ${rule}: ${clip(first.message)} (${at})`;
  });
  if (rules.length > MAX_RULE_LINES) {
    lines.push(`- …and ${rules.length - MAX_RULE_LINES} more rule type(s)`);
  }
  const header = `Fix these before continuing — ${findings.length} gate violation(s) across ${rules.length} rule type(s):`;
  return truncate(`${header}\n${lines.join('\n')}`);
}

/**
 * Run gates against files tool changed; record outcome.
 *
 * @param {CheckEditDeps} deps - Detector dependencies.
 * @param {ToolPostEvent} event - Post-tool event.
 * @returns {Promise<PawResponse>} `block` with findings, or `noop` when clean.
 *
 * @description
 * Clear each edited file stale violations, session and project scope,
 * then record the gate findings. Return `block` when one reaches `blockOn`;
 * otherwise `noop`, and what was recorded nudges on the next `tool.pre`.
 * Related files with a row run in the same pass; their findings are neither
 * recorded nor blocking, and their rows that no finding repeats clear.
 * Detached gates are asked to run and not waited for.
 */
export async function checkEdit(
  deps: CheckEditDeps,
  event: ToolPostEvent,
): Promise<PawResponse> {
  const paths = event.editedPaths;
  if (paths.length === 0) {
    return { kind: 'noop' };
  }

  const related =
    deps.related === undefined ? [] : await openRelatedFiles(deps.store, deps.related, paths);
  const judged = judgeReport(await deps.gates.runForFiles([...paths, ...related]));
  const fixing = new Set(related);
  const own = judged.filter(({ finding }) => !fixing.has(finding.file));
  await replaceViolations(deps.store, event.sessionId, paths, own.map(gateViolation));
  await clearRelated(deps.store, related, judged, deps.late);

  deps.late?.request(paths);

  const blocking = own.filter(({ blocks }) => blocks).map(({ finding }) => finding);
  return blocking.length === 0
    ? { kind: 'noop' }
    : { kind: 'block', reason: formatFindings(blocking) };
}
