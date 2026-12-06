/**
 * PAW Node Protected Paths
 *
 * @fileoverview Find the protected files among a tool's targets on disk. Each
 * target is tested as given and as the file its links lead to, so `..` segments,
 * symlinks and junctions reach the same answer. Other Windows spellings of a path
 * are read as the file they name. Hard links are not resolved.
 *
 * @module @paw/adapters/file/nodeProtectedPaths
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { protectedPathMatcher } from '@paw/core';

/**
 * Links followed by hand before a chain counts as a loop.
 */
const MAX_HOPS = 40;

/**
 * Platforms whose default file system ignores case.
 */
const CASELESS: readonly NodeJS.Platform[] = ['win32', 'darwin'];

/**
 * Plain form of a Windows path.
 *
 * @param {string} path - Path a tool names.
 * @returns {string} Path without `\\?\` prefix, stream suffixes, and dots or spaces that end a name; `/c/x` as `c:/x`.
 */
function plainWindowsPath(path: string): string {
  const bare = path
    .replace(/^[\\/]{2}[?.][\\/]/, '')
    .replace(/^\/([A-Za-z])(?=\/)/, '$1:');
  const drive = /^[A-Za-z]:/.exec(bare)?.[0] ?? '';
  const names = bare.slice(drive.length).replace(/:[^\\/]*/g, '');
  return drive + names.replace(/(?<=[^\\/. ])[. ]+(?=[\\/]|$)/g, '');
}

/**
 * Target of a link whose end does not exist.
 *
 * @param {string} path - Absolute path.
 * @returns {string | null} Absolute link target, or null when the path is no link.
 */
function danglingTarget(path: string): string | null {
  try {
    return resolve(dirname(path), readlinkSync(path));
  } catch {
    return null;
  }
}

/**
 * Path with every link resolved, for a file that may not exist yet.
 *
 * @param {string} path - Absolute path.
 * @param {number} [hops] - Dangling links left to follow.
 * @returns {string} Real path of the deepest existing part, with the rest appended; the path itself at a link loop.
 */
function realPath(path: string, hops = MAX_HOPS): string {
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    if (parent === path || hops === 0) {
      return path;
    }
    const target = danglingTarget(path);
    return target === null
      ? join(realPath(parent, hops), basename(path))
      : realPath(target, hops - 1);
  }
}

/**
 * Make the protected-file lookup of a repo.
 *
 * @param {string} root - Absolute repo root.
 * @param {() => Promise<readonly string[]>} readGlobs - Read the globs in force; called once per lookup.
 * @param {NodeJS.Platform} [platform] - Platform whose path rules apply; default the running one.
 * @returns {(paths: readonly string[]) => Promise<readonly string[]>} The given paths that are protected; relative ones resolve against the root.
 */
export function createNodeProtectedPaths(
  root: string,
  readGlobs: () => Promise<readonly string[]>,
  platform: NodeJS.Platform = process.platform,
): (paths: readonly string[]) => Promise<readonly string[]> {
  return async (paths) => {
    const globs = paths.length === 0 ? [] : await readGlobs();
    if (globs.length === 0) {
      return [];
    }
    const matches = protectedPathMatcher(globs, CASELESS.includes(platform));
    const protectedIn = (base: string, target: string): boolean => {
      const inner = relative(base, target);
      return !isAbsolute(inner) && matches(inner);
    };
    const realRoot = realPath(root);
    return paths.filter((path) => {
      const target = resolve(root, platform === 'win32' ? plainWindowsPath(path) : path);
      return protectedIn(root, target) || protectedIn(realRoot, realPath(target));
    });
  };
}
