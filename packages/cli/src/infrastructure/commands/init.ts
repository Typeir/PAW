/**
 * PAW CLI — init / sync commands
 *
 * @fileoverview `paw init` attach PAW to current repo: write
 * `.paw/config.json` (host-agnostic descriptor: gates dir, connector),
 * `.paw/.gitignore`, and a `.git/hooks/pre-commit` that run
 * `paw gates --staged`. Host hook config is not written. `paw sync` be
 * same in merge mode: re-apply non-destructively, keep whatever repo already
 * declare; it first removes files an older PAW copied into `.paw/`, through
 * core's `applyPrune`. Both be process shell around core's `applyInit`, the
 * attach use-case shared by `paw`, `paw-setup`, and console. `--dry-run`
 * plan and write nothing.
 *
 * @module @paw/cli/infrastructure/commands/init
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { applyInit, applyPrune, readInitPlan, readPrunePlan, type InitMode } from '@paw/core';
import { createNodeFileTree, createNodeFs } from '@paw/adapters';
import { formatLegacyPrune } from '../../domain/format.js';

/**
 * Walk up from directory to nearest git repository root.
 *
 * @param {string} start - Where to start looking.
 * @returns {string | null} Repo root, or null when not inside one.
 */
function findRepoRoot(start: string): string | null {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.git'))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
}

/**
 * Repo root of current directory.
 *
 * @param {string} label - Command name for the error.
 * @returns {string} Repo root.
 * @throws {Error} When not inside a git repository.
 */
function requireRepoRoot(label: string): string {
  const root = findRepoRoot(process.cwd());
  if (root === null) {
    throw new Error(`paw ${label}: not inside a git repository`);
  }
  return root;
}

/**
 * Remove pre-5.0 leftovers from current repository, then re-apply init in merge mode.
 *
 * @param {string[]} rest - Words after `sync`.
 * @param {(lines: string[]) => void} print - Line printer.
 * @returns {Promise<number>} Exit code from {@link runInit}.
 */
export async function runSync(
  rest: string[],
  print: (lines: string[]) => void,
): Promise<number> {
  const dryRun = rest.includes('--dry-run');
  const root = requireRepoRoot('sync');
  const prune = dryRun ? readPrunePlan : applyPrune;
  const lines = formatLegacyPrune(await prune(root, createNodeFs(), createNodeFileTree()), dryRun);
  if (lines.length > 0) {
    print([`prune: ${dryRun ? 'dry run · ' : ''}${root}`, ...lines]);
  }
  return runInit(rest, print, 'merge');
}

/**
 * Attach or re-sync PAW to current repository.
 *
 * @param {string[]} rest - Words after `init` / `sync`.
 * @param {(lines: string[]) => void} print - Line printer.
 * @param {InitMode} mode - `create` for init, `merge` for sync, `override` to replace.
 * @returns {Promise<number>} 0 on success, 1 when plan refused.
 */
export async function runInit(
  rest: string[],
  print: (lines: string[]) => void,
  mode: InitMode,
): Promise<number> {
  const dryRun = rest.includes('--dry-run');
  const label = mode === 'merge' ? 'sync' : 'init';
  const root = requireRepoRoot(label);
  const fs = createNodeFs();
  const plan = dryRun ? await readInitPlan(root, fs, mode) : await applyInit(root, fs, mode);
  const verb = dryRun ? 'would write' : 'wrote';
  print([
    `${label}: ${dryRun ? 'dry run · ' : ''}${root}`,
    ...plan.writes.map((write) => `  ${verb} ${write.path}`),
  ]);
  if (plan.refusal !== undefined) {
    print([`  refused: ${plan.refusal.reason}`]);
    return 1;
  }
  return 0;
}
