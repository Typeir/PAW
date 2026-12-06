/**
 * PAW Code Watch
 *
 * @fileoverview Tell whether the sources a process was started from have
 * changed since. Covers the `src` tree, manifest, and lockfile of a package and
 * of every local package it depends on, by name, modification time, and size.
 *
 * @module @paw/daemon/infrastructure/codeWatch
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Files of a package, besides its `src` tree, that decide what it loads.
 */
const MANIFESTS = ['package.json', 'package-lock.json'] as const;

/**
 * Prefix of a dependency on a local package.
 */
const LOCAL = 'file:';

/**
 * A package and every local package it depends on.
 *
 * @param {string} dir - Absolute package directory.
 * @param {Set<string>} [found] - Directories found so far.
 * @returns {Set<string>} Absolute package directories.
 */
function packageClosure(dir: string, found: Set<string> = new Set()): Set<string> {
  if (found.has(dir)) {
    return found;
  }
  found.add(dir);
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  for (const spec of Object.values(manifest.dependencies ?? {})) {
    if (spec.startsWith(LOCAL)) {
      packageClosure(resolve(dir, spec.slice(LOCAL.length)), found);
    }
  }
  return found;
}

/**
 * Source entries of packages with their modification times.
 *
 * @param {Iterable<string>} dirs - Absolute package directories.
 * @returns {Map<string, { mtimeMs: number; size: number }>} Stats by path.
 */
function scan(dirs: Iterable<string>): Map<string, { mtimeMs: number; size: number }> {
  const entries = new Map<string, { mtimeMs: number; size: number }>();
  for (const dir of dirs) {
    const sources = readdirSync(join(dir, 'src'), { recursive: true }).map((name) =>
      join('src', String(name)),
    );
    for (const name of [...MANIFESTS.filter((file) => existsSync(join(dir, file))), ...sources]) {
      const path = join(dir, name);
      const { mtimeMs, size } = statSync(path);
      entries.set(path, { mtimeMs, size });
    }
  }
  return entries;
}

/**
 * Watch the code a process runs.
 *
 * @param {string} packageDir - Absolute directory of the package the process was started from.
 * @param {number} startedAt - Process start, ms since the epoch; a file changed between it and this call counts as a change.
 * @returns {() => boolean} True while every source is as it was at the start; false when one cannot be read.
 */
export function watchCode(packageDir: string, startedAt: number): () => boolean {
  const dirs = packageClosure(resolve(packageDir));
  const stamp = (entries: ReturnType<typeof scan>): string => JSON.stringify([...entries]);
  const first = scan(dirs);
  const loaded = stamp(first);
  const now = Date.now();
  const changedWhileLoading = [...first.values()].some(
    ({ mtimeMs }) => mtimeMs > startedAt && mtimeMs <= now,
  );
  return () => {
    try {
      return !changedWhileLoading && stamp(scan(dirs)) === loaded;
    } catch {
      return false;
    }
  };
}
