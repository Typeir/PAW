/**
 * PAW Related Violations
 *
 * @fileoverview Clear findings that an edit fixed in another file, such as a
 * missing test the edit wrote. The gates name the related files. A related file
 * is gated only while it has an unresolved row, and only to resolve the rows, of
 * any session, that the fresh run no longer reports; it never gets new rows. A
 * run with a `gate-error` clears nothing. Rows of detached gates are left to
 * their queue.
 *
 * @module @paw/core/application/relatedViolations
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { GATE_ERROR_RULE } from '../domain/gate.js';
import type { JudgedFinding } from '../domain/gateSeverity.js';
import type { RelatedFiles, StorePort } from '../ports/index.js';
import type { LateGates } from './lateGates.js';

/**
 * Key of one rule on one file.
 *
 * @param {string} file - Project-relative path.
 * @param {string} rule - Rule id.
 * @returns {string} The key.
 */
function ruleOn(file: string, rule: string): string {
  return `${file}\u0000${rule}`;
}

/**
 * Related files of an edit that have an unresolved row.
 *
 * @param {StorePort} store - Violation store.
 * @param {RelatedFiles} related - The gates' related-file rules.
 * @param {readonly string[]} paths - Edited project-relative paths.
 * @returns {Promise<readonly string[]>} Related files other than the edited ones, each once.
 */
export async function openRelatedFiles(
  store: StorePort,
  related: RelatedFiles,
  paths: readonly string[],
): Promise<readonly string[]> {
  const edited = new Set(paths);
  const named = new Set((await related.relatedFiles(paths)).filter((file) => !edited.has(file)));
  if (named.size === 0) {
    return [];
  }
  const open = new Set((await store.outstanding()).map((row) => row.filePath));
  return [...named].filter((file) => open.has(file));
}

/**
 * Resolve the rows on related files that a fresh run no longer reports.
 *
 * @param {StorePort} store - Violation store.
 * @param {readonly string[]} files - Related files the run covered.
 * @param {readonly JudgedFinding[]} judged - Findings of that run.
 * @param {LateGates} [late] - Detached gates, whose rows stay; omit for none.
 * @returns {Promise<number>} Rows resolved; 0 after a `gate-error`.
 */
export async function clearRelated(
  store: StorePort,
  files: readonly string[],
  judged: readonly JudgedFinding[],
  late?: LateGates,
): Promise<number> {
  if (files.length === 0 || judged.some(({ finding }) => finding.rule === GATE_ERROR_RULE)) {
    return 0;
  }
  const scope = new Set(files);
  const found = new Set(judged.map(({ finding }) => ruleOn(finding.file, finding.rule)));
  const isLate = late === undefined ? () => false : await late.lateRules();
  const stale = (await store.outstanding()).filter(
    (row) =>
      scope.has(row.filePath) && !isLate(row.rule) && !found.has(ruleOn(row.filePath, row.rule)),
  );
  return stale.length === 0 ? 0 : store.resolve(stale.map((row) => row.id));
}
