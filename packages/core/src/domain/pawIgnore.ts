/**
 * PAW Ignore File
 *
 * @fileoverview Match repo paths against a `.pawignore` and the built-in skips.
 * One glob per line, by the rules of {@link module:@paw/core/domain/pathGlob};
 * blank lines and lines starting with `#` are skipped. Matching is
 * case-sensitive.
 *
 * @module @paw/core/domain/pawIgnore
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { pathGlobMatcher } from './pathGlob.js';

/**
 * Ignore file name, at the repo root.
 */
export const PAW_IGNORE_FILE = '.pawignore';

/**
 * Patterns every repo skips, with or without a `.pawignore`. Files in a Claude
 * Code worktree are gated by the worktree's own commit.
 */
const BUILT_IN = [
  '.paw',
  '.git',
  'node_modules',
  'dist',
  'coverage',
  '.next',
  '.claude/worktrees',
] as const;

/**
 * Build the path test for a repo's ignore file.
 *
 * @param {string} text - `.pawignore` text; empty when the file does not exist.
 * @returns {(path: string) => boolean} True when a repo-relative path is ignored; a path with a `..` segment never is.
 */
export function pawIgnoreMatcher(text: string): (path: string) => boolean {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  return pathGlobMatcher([...BUILT_IN, ...lines]);
}
