/**
 * PAW CLI — gates command.
 *
 * @fileoverview `paw gates` run repo quality gates, diff-scoped. Default to working-tree change set (unstaged + staged + untracked); `--staged` narrow to index for pre-commit check, paths the commit deletes included. Both feed `@paw/adapters` node runner pawd use on hook.
 *
 * @module @paw/cli/infrastructure/commands/gates
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { execFileSync } from 'node:child_process';
import { createNodeGateRunner } from '@paw/adapters';
import { parseArgs } from '../../domain/context.js';
import { formatGateReport } from '../../domain/format.js';

/**
 * Paths a git command lists, or empty list when git missing or command fail. `-z` keeps names as they are; without it git quotes any name outside ASCII.
 *
 * @param {string} root - repository root.
 * @param {readonly string[]} args - git arguments; the command must accept `-z`.
 * @returns {string[]} project-relative paths, `/`-separated.
 */
function gitPaths(root: string, args: readonly string[]): string[] {
  try {
    return execFileSync('git', [...args, '-z'], { cwd: root, encoding: 'utf8' })
      .split('\0')
      .filter((path) => path.length > 0);
  } catch {
    return [];
  }
}

/**
 * Paths a gate run covers.
 *
 * @interface GatedFiles
 * @property {readonly string[]} files - Changed paths.
 * @property {readonly string[]} [deleted] - Paths the index deletes; present for the staged scope only.
 */
interface GatedFiles {
  readonly files: readonly string[];
  readonly deleted?: readonly string[];
}

/**
 * Resolve diff-scoped file set: working-tree changes, or staged index. The old path of a staged rename counts as deleted.
 *
 * @param {string} root - repository root.
 * @param {'changed' | 'staged'} scope - which diff to resolve.
 * @returns {GatedFiles} deduped, project-relative paths.
 */
function resolveFiles(root: string, scope: 'changed' | 'staged'): GatedFiles {
  if (scope === 'staged') {
    const staged = ['diff', '--cached', '--name-only'];
    return {
      files: gitPaths(root, [...staged, '--diff-filter=ACMR']),
      deleted: gitPaths(root, [...staged, '--no-renames', '--diff-filter=D']),
    };
  }
  const changed = new Set([
    ...gitPaths(root, ['diff', '--name-only', 'HEAD']),
    ...gitPaths(root, ['diff', '--cached', '--name-only']),
    ...gitPaths(root, ['ls-files', '--others', '--exclude-standard']),
  ]);
  return { files: [...changed] };
}

/**
 * Run `gates` subcommand.
 *
 * @param {string[]} rest - words after `gates`.
 * @param {(lines: string[]) => void} print - line printer.
 * @returns {Promise<number>} 0 when every gate pass (or nothing changed), 1 on failure.
 */
export async function runGates(
  rest: string[],
  print: (lines: string[]) => void,
): Promise<number> {
  const args = parseArgs(rest, []);
  const scope = args.flags.has('staged') ? 'staged' : 'changed';
  const root = process.cwd();
  const { files, deleted } = resolveFiles(root, scope);
  if (files.length === 0 && !deleted?.length) {
    print([`gates: nothing ${scope} to check`]);
    return 0;
  }
  const report = await createNodeGateRunner(root).runForFiles(files, deleted);
  print(formatGateReport(report));
  return report.overall === 'PASS' ? 0 : 1;
}
