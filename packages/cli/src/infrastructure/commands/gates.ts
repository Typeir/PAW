/**
 * PAW CLI — gates command.
 *
 * @fileoverview `paw gates` run repo quality gates, diff-scoped. Default to working-tree change set (unstaged + staged + untracked); `--staged` narrow to index for pre-commit check, paths the commit deletes included. A staged run also asks for, and uses up, the operator's approval of one commit. Both feed `@paw/adapters` node runner pawd use on hook.
 *
 * @module @paw/cli/infrastructure/commands/gates
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { execFileSync } from 'node:child_process';
import { createNodeCommitApprovals, createNodeGateRunner } from '@paw/adapters';
import type { CommitSettlement, HealthReport } from '@paw/core';
import { approvalLines } from '../../domain/approvalText.js';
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
 * Run the gates over the index, with the operator's approvals of the staged content, and record the outcome.
 *
 * @param {string} root - repository root.
 * @param {readonly string[]} files - staged paths.
 * @param {readonly string[]} deleted - paths the index deletes.
 * @returns {Promise<{ report: HealthReport; settled: CommitSettlement }>} report, and the requests and uses recorded.
 */
async function runCommitGates(
  root: string,
  files: readonly string[],
  deleted: readonly string[],
): Promise<{ report: HealthReport; settled: CommitSettlement }> {
  const approvals = createNodeCommitApprovals(root);
  const approved = await approvals.approvedGates();
  const report = await createNodeGateRunner(root).runForFiles(files, { deleted, approved });
  return { report, settled: await approvals.settle(report) };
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
  if (deleted === undefined) {
    const report = await createNodeGateRunner(root).runForFiles(files);
    print(formatGateReport(report));
    return report.overall === 'PASS' ? 0 : 1;
  }
  const { report, settled } = await runCommitGates(root, files, deleted);
  print([...formatGateReport(report), ...approvalLines(settled)]);
  return report.overall === 'PASS' ? 0 : 1;
}
