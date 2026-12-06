/**
 * PAW Node File Tree Adapter
 *
 * @fileoverview {@link FileTreePort} over `node:fs/promises`. Symbolic links and
 * junctions are not followed and not listed. A missing path lists empty and
 * removes nothing; every other error propagates.
 *
 * @module @paw/adapters/file/nodeFileTree
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { FileTreePort } from '@paw/core';
import { lstat, readdir, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Whether a path is a real directory; a link to one is not.
 *
 * @param {string} path - Path to test.
 * @returns {Promise<boolean>} True for a directory; false when missing or anything else.
 */
async function isRealDir(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw err;
  }
}

/**
 * List files under a directory.
 *
 * @param {string} dir - Directory to walk.
 * @returns {Promise<string[]>} Paths relative to `dir`, `/`-separated, sorted.
 */
async function walk(dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const nested = await walk(join(dir, entry.name));
      files.push(...nested.map((name) => `${entry.name}/${name}`));
    } else if (entry.isFile()) {
      files.push(entry.name);
    }
  }
  return files.sort();
}

/**
 * Make Node file tree adapter.
 *
 * @returns {FileTreePort} File tree port behind `node:fs/promises`.
 */
export function createNodeFileTree(): FileTreePort {
  return {
    async listFiles(dir: string): Promise<readonly string[]> {
      return (await isRealDir(dir)) ? walk(dir) : [];
    },

    async removeFile(path: string): Promise<void> {
      await rm(path, { force: true });
    },

    async removeEmptyDir(dir: string): Promise<void> {
      if ((await isRealDir(dir)) && (await readdir(dir)).length === 0) {
        await rmdir(dir);
      }
    },
  };
}
