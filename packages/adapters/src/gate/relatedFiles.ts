/**
 * PAW Gate Related Files
 *
 * @fileoverview Ask loaded gates which files an edit can fix, through their
 * optional `related(path)`. Paths come back project-relative and `/`-separated.
 * A `related` that throws or returns anything but an array of strings names no
 * file for that path, and the reason goes to `report`.
 *
 * @module @paw/adapters/gate/relatedFiles
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { toProjectRelative, type QualityGate } from '@paw/core';

/**
 * Gate that declares a `related` rule.
 */
type RelatedGate = QualityGate & Required<Pick<QualityGate, 'related'>>;

/**
 * Files one gate names for one edited path.
 *
 * @param {RelatedGate} gate - Gate with a `related` rule.
 * @param {string} file - Edited project-relative path.
 * @returns {readonly string[]} What `related` returned.
 * @throws {Error} When `related` throws or returns anything but an array of strings.
 */
function namedBy(gate: RelatedGate, file: string): readonly string[] {
  const named: unknown = gate.related(file);
  if (!Array.isArray(named) || !named.every((entry) => typeof entry === 'string')) {
    throw new Error('related must return an array of paths');
  }
  return named as readonly string[];
}

/**
 * Files the gates name for edited paths, each once.
 *
 * @param {string} rootDir - Absolute project root.
 * @param {readonly QualityGate[]} gates - Loaded gates; those without `related` name nothing.
 * @param {readonly string[]} relativePaths - Edited project-relative paths.
 * @param {(reason: string) => void} report - Receive why a gate named nothing for a path.
 * @returns {readonly string[]} Project-relative paths, `/`-separated, without a leading `./`.
 */
export function gateRelatedFiles(
  rootDir: string,
  gates: readonly QualityGate[],
  relativePaths: readonly string[],
  report: (reason: string) => void,
): readonly string[] {
  const named = new Set<string>();
  for (const gate of gates) {
    if (typeof gate.related !== 'function') {
      continue;
    }
    for (const file of relativePaths) {
      try {
        namedBy(gate as RelatedGate, file).forEach((entry) =>
          named.add(toProjectRelative(rootDir, entry).replace(/^\.\//, '')),
        );
      } catch (err: unknown) {
        const reason = err instanceof Error ? err.message : String(err);
        report(`gate ${gate.id} related("${file}") named nothing: ${reason}`);
      }
    }
  }
  return [...named];
}
