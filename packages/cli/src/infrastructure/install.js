// @ts-check
/**
 * PAW CLI Install
 *
 * @fileoverview Where this PAW checkout is and how to run its TypeScript CLI.
 * tsx is named by absolute path from the cli package's own dependencies: a bare
 * `--import tsx` resolves against the caller's working directory and fails in a
 * repository without tsx. Plain JavaScript, because `paw hook` loads it without a
 * TypeScript loader.
 *
 * @module @paw/cli/infrastructure/install
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectId } from '@paw/daemon/endpoint';

/**
 * Absolute directory of the cli package.
 */
export const CLI_PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Id of this checkout. A pawd reports the id of the checkout it was started from.
 */
export const INSTALL_ID = projectId(CLI_PACKAGE);

/**
 * Node arguments that run the TypeScript CLI.
 *
 * @param {string[]} words - Command line after `paw`.
 * @returns {string[]} Arguments for `process.execPath`.
 */
export function cliArgs(words) {
  return [
    join(CLI_PACKAGE, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    join(CLI_PACKAGE, 'src', 'infrastructure', 'main.ts'),
    ...words,
  ];
}
