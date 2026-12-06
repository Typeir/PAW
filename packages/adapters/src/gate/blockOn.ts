/**
 * PAW Block Threshold Reader
 *
 * @fileoverview Reads `blockOn` from a repository's `.paw/config.json`.
 *
 * @module @paw/adapters/gate/blockOn
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { readBlockOn, type GateSeverity } from '@paw/core';
import { createNodeConfigDocument } from '../config/nodeConfigDocument.js';

/**
 * Lowest gate severity that blocks in a repository.
 *
 * @param {string} rootDir - Absolute project root.
 * @returns {Promise<GateSeverity>} The threshold; rejects when the config does not read or the value is refused.
 */
export async function nodeBlockOn(rootDir: string): Promise<GateSeverity> {
  const read = readBlockOn(await createNodeConfigDocument(rootDir).read());
  if (!read.ok) {
    throw new Error(`${read.reason} in .paw/config.json`);
  }
  return read.level;
}
