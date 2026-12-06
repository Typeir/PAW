/**
 * PAW Protected Paths
 *
 * @fileoverview The `protectedPaths` globs of `.paw/config.json`: files no agent
 * tool may write. Glob rules are those of
 * {@link module:@paw/core/domain/pathGlob}. The copies in a Claude Code worktree
 * under `.claude/worktrees/<name>/` are covered too.
 *
 * @module @paw/core/domain/protectedPaths
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { ConfigDocument } from './config.js';
import { pathGlobMatcher } from './pathGlob.js';

/**
 * Root of a Claude Code worktree inside the repo.
 */
const WORKTREE_ROOT = /^\.claude\/worktrees\/[^/]+\//i;

/**
 * Globs read from a config.
 *
 * @interface ProtectedPathGlobs
 * @property {readonly string[]} globs - Usable globs, trimmed; empty when the key is absent.
 * @property {string | null} problem - Why the value or some entries are refused, or null.
 */
export interface ProtectedPathGlobs {
  readonly globs: readonly string[];
  readonly problem: string | null;
}

/**
 * Whether an entry is a glob that can match a repo file.
 *
 * @param {unknown} entry - Entry of the list.
 * @returns {boolean} False for a non-string, a blank, a bare `/`, a `#` or `!` prefix, a backslash, or a `..` segment.
 */
function isUsable(entry: unknown): entry is string {
  return (
    typeof entry === 'string' &&
    !/^\s*(?:[#!]|\/*\s*$)/.test(entry) &&
    !entry.includes('\\') &&
    !entry.trim().split('/').includes('..')
  );
}

/**
 * Read the `protectedPaths` list. Usable entries stay in force next to refused ones.
 *
 * @param {ConfigDocument} config - The parsed config object.
 * @returns {ProtectedPathGlobs} The globs, and what is wrong with the value.
 */
export function readProtectedPaths(config: ConfigDocument): ProtectedPathGlobs {
  const value = config.protectedPaths ?? [];
  if (!Array.isArray(value)) {
    return { globs: [], problem: 'protectedPaths must be a list of globs' };
  }
  const refused = value.filter((entry) => !isUsable(entry));
  return {
    globs: value.filter(isUsable).map((entry) => entry.trim()),
    problem:
      refused.length === 0
        ? null
        : `protectedPaths has entries that match no file: ${JSON.stringify(refused)}; ` +
          'use globs relative to the repository root, with / separators',
  };
}

/**
 * Build the test for protected files.
 *
 * @param {readonly string[]} globs - Globs from {@link readProtectedPaths}.
 * @param {boolean} ignoreCase - Whether the file system ignores case.
 * @returns {(path: string) => boolean} True when a repo-relative path is protected. `dir/**` covers `dir` itself.
 */
export function protectedPathMatcher(
  globs: readonly string[],
  ignoreCase: boolean,
): (path: string) => boolean {
  const matches = pathGlobMatcher(globs, ignoreCase);
  return (path) => {
    const norm = `${path.replace(/\\/g, '/')}/`;
    return matches(norm) || matches(norm.replace(WORKTREE_ROOT, ''));
  };
}
