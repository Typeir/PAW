/**
 * PAW Protected Globs In Force
 *
 * @fileoverview Read the `protectedPaths` globs for a resident pawd, fresh per
 * call. The commit approvals are always protected: only the operator's answer in
 * the console writes them. While the config does not read, the last globs stay in
 * force.
 *
 * @module @paw/cli/application/protectedGlobs
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { APPROVALS_FILE, readProtectedPaths, type ConfigDocument } from '@paw/core';

/**
 * Make the reader of the globs in force.
 *
 * @param {() => Promise<ConfigDocument>} readConfig - Read the repo config.
 * @param {(message: string) => void} warn - Report a refused entry or an unreadable config.
 * @returns {() => Promise<readonly string[]>} Reader; never rejects.
 */
export function createProtectedGlobs(
  readConfig: () => Promise<ConfigDocument>,
  warn: (message: string) => void,
): () => Promise<readonly string[]> {
  let globs: readonly string[] = [APPROVALS_FILE];
  return async () => {
    try {
      const read = readProtectedPaths(await readConfig());
      if (read.problem !== null) {
        warn(`${read.problem} in .paw/config.json`);
      }
      globs = [APPROVALS_FILE, ...read.globs];
    } catch (err: unknown) {
      warn(`protected paths unchanged: .paw/config.json did not read: ${String(err)}`);
    }
    return globs;
  };
}
