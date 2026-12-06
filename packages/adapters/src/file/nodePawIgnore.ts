/**
 * PAW Node Ignore Test
 *
 * @fileoverview Path test over a repo's `.pawignore` on disk. The file is read on
 * every call and recompiled when its text changed, so an edit applies to a
 * resident daemon at once. A missing file leaves the built-in skips; every other
 * read error propagates.
 *
 * @module @paw/adapters/file/nodePawIgnore
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAW_IGNORE_FILE, pawIgnoreMatcher } from '@paw/core';

/**
 * Make the ignore test of a repo.
 *
 * @param {string} root - Absolute repo root.
 * @returns {(path: string) => boolean} True when a repo-relative path is ignored.
 */
export function createNodePawIgnore(root: string): (path: string) => boolean {
  const file = join(root, PAW_IGNORE_FILE);
  let text = '';
  let matches = pawIgnoreMatcher(text);
  return (path) => {
    const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (current !== text) {
      text = current;
      matches = pawIgnoreMatcher(text);
    }
    return matches(path);
  };
}
