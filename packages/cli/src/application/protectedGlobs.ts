/**
 * PAW Protected Globs In Force
 *
 * @fileoverview Read the `protectedPaths` globs for a resident pawd, fresh per
 * call. While the config does not read, the last globs stay in force; before the
 * first successful read there are none.
 *
 * @module @paw/cli/application/protectedGlobs
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { readProtectedPaths, type ConfigDocument } from '@paw/core';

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
  let globs: readonly string[] = [];
  return async () => {
    try {
      const read = readProtectedPaths(await readConfig());
      if (read.problem !== null) {
        warn(`${read.problem} in .paw/config.json`);
      }
      globs = read.globs;
    } catch (err: unknown) {
      warn(`protected paths unchanged: .paw/config.json did not read: ${String(err)}`);
    }
    return globs;
  };
}
