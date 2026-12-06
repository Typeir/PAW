/**
 * PAW Apply Ignores
 *
 * @fileoverview Drop the gate findings a repo ignores: those on an ignored file,
 * and those a `paw:gate:` directive in the file suppresses. The caller decides
 * which files a gate ignores; directives apply to every gate.
 *
 * @module @paw/core/application/applyIgnores
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { GateFinding } from '../domain/gate.js';
import {
  isSuppressed,
  parseIgnoreDirectives,
  type IgnoreDirectives,
} from '../domain/gateIgnore.js';

/**
 * What decides whether a finding is ignored.
 *
 * @interface IgnoreDeps
 * @property {(path: string) => boolean} isIgnored - True when a repo-relative path is ignored.
 * @property {(path: string) => Promise<string>} readFile - Text of a repo-relative file; rejects when it cannot read.
 */
export interface IgnoreDeps {
  readonly isIgnored: (path: string) => boolean;
  readonly readFile: (path: string) => Promise<string>;
}

/**
 * Directives of each file the findings name. A file that cannot be read, such as
 * a missing one, has none, so its findings are kept.
 *
 * @param {readonly GateFinding[]} findings - Findings naming the files.
 * @param {IgnoreDeps['readFile']} readFile - File reader.
 * @returns {Promise<Map<string, IgnoreDirectives>>} Directives by file.
 */
async function directivesByFile(
  findings: readonly GateFinding[],
  readFile: IgnoreDeps['readFile'],
): Promise<Map<string, IgnoreDirectives>> {
  const byFile = new Map<string, IgnoreDirectives>();
  for (const file of new Set(findings.map((finding) => finding.file))) {
    const text = await readFile(file).catch(() => '');
    byFile.set(file, parseIgnoreDirectives(text));
  }
  return byFile;
}

/**
 * Findings of one gate that remain after `.pawignore` and directives.
 *
 * @param {string} gateId - Gate that produced the findings.
 * @param {readonly GateFinding[]} findings - Findings as the gate returned them.
 * @param {IgnoreDeps} deps - Ignore test and file reader.
 * @returns {Promise<GateFinding[]>} Findings to report.
 */
export async function applyIgnores(
  gateId: string,
  findings: readonly GateFinding[],
  deps: IgnoreDeps,
): Promise<GateFinding[]> {
  const gated = findings.filter((finding) => !deps.isIgnored(finding.file));
  const directives = await directivesByFile(gated, deps.readFile);
  return gated.filter(
    (finding) =>
      !isSuppressed(
        directives.get(finding.file) as IgnoreDirectives,
        gateId,
        finding.rule,
        finding.line,
      ),
  );
}
