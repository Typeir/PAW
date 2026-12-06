/**
 * PAW Node Git-Ignored Test
 *
 * @fileoverview Ask git which repo paths it ignores. A tracked file is never
 * ignored, whatever `.gitignore` says. Files in a submodule are judged by the
 * submodule. Where git cannot answer, the built-in skips apply. `.git` is
 * always ignored.
 *
 * @module @paw/adapters/file/nodeGitIgnored
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { spawnSync } from 'node:child_process';
import { join, posix } from 'node:path';
import { pawIgnoreMatcher } from '@paw/core';

/**
 * Limit on one git call, in milliseconds.
 */
const GIT_TIMEOUT_MS = 10_000;

/**
 * Variables a git hook sets that bind a child git to the outer repository.
 */
const REPO_VARIABLES = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX'] as const;

/**
 * Environment without the outer repository's variables.
 *
 * @returns {NodeJS.ProcessEnv} Environment for a git call in another repository.
 */
function unboundEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of REPO_VARIABLES) {
    delete env[name];
  }
  return env;
}

/**
 * Run `git check-ignore` over paths.
 *
 * @param {string} cwd - Directory the paths are relative to.
 * @param {readonly string[]} paths - Paths to test.
 * @param {NodeJS.ProcessEnv} env - Environment for git.
 * @returns {string[] | null} Ignored paths, or null when git gave no answer.
 */
function checkIgnore(
  cwd: string,
  paths: readonly string[],
  env: NodeJS.ProcessEnv,
): string[] | null {
  const run = spawnSync('git', ['check-ignore', '-z', '--stdin'], {
    cwd,
    env,
    input: paths.join('\0'),
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return run.status === 0 || run.status === 1
    ? run.stdout.split('\0').filter((path) => path !== '')
    : null;
}

/**
 * Test paths one directory at a time, each in the repository that holds it.
 *
 * @param {string} root - Absolute repo root.
 * @param {readonly string[]} paths - Repo-relative paths, `/`-separated.
 * @returns {string[]} Ignored paths.
 */
function checkByDirectory(root: string, paths: readonly string[]): string[] {
  const builtIn = pawIgnoreMatcher('');
  const env = unboundEnv();
  return [...new Set(paths.map((path) => posix.dirname(path)))].flatMap((dir) => {
    const inDir = paths.filter((path) => posix.dirname(path) === dir);
    const names = checkIgnore(join(root, dir), inDir.map((path) => posix.basename(path)), env);
    return inDir.filter((path) =>
      names === null ? builtIn(path) : names.includes(posix.basename(path)),
    );
  });
}

/**
 * Paths git ignores.
 *
 * @param {string} root - Absolute repo root.
 * @param {readonly string[]} paths - Repo-relative paths, `/`-separated.
 * @returns {ReadonlySet<string>} The ignored ones.
 */
export function gitIgnored(root: string, paths: readonly string[]): ReadonlySet<string> {
  const inGitDir = paths.filter((path) => path.split('/').includes('.git'));
  const asked = paths.filter((path) => !inGitDir.includes(path));
  if (asked.length === 0) {
    return new Set(inGitDir);
  }
  const answer = checkIgnore(root, asked, process.env) ?? checkByDirectory(root, asked);
  return new Set([...inGitDir, ...answer]);
}
