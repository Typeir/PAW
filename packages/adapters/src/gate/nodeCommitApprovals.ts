/**
 * PAW Node Commit Approvals
 *
 * @fileoverview Commit approvals over `.paw/approvals.json` and the `git` on PATH.
 * In a git hook, git's environment names the index of the commit at hand, a
 * partial commit's included.
 *
 * @module @paw/adapters/gate/nodeCommitApprovals
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import {
  APPROVALS_FILE,
  createCommitApprovals,
  type ApprovalFilePort,
  type CommitApproval,
  type CommitApprovals,
  type StagedContentPort,
} from '@paw/core';

/**
 * Moves of HEAD looked at for a commit made with an approval.
 */
const REFLOG_DEPTH = '1000';

/**
 * Records of a repository on disk.
 *
 * @param {() => string} root - Absolute repo root.
 * @returns {ApprovalFilePort} The port.
 */
function approvalFile(root: () => string): ApprovalFilePort {
  return {
    async read() {
      let text: string;
      try {
        text = await readFile(join(root(), APPROVALS_FILE), 'utf8');
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return [];
        }
        throw err;
      }
      const records: unknown = JSON.parse(text);
      if (!Array.isArray(records)) {
        throw new Error(`${APPROVALS_FILE} must hold a list`);
      }
      return records as CommitApproval[];
    },
    async write(records) {
      const path = join(root(), APPROVALS_FILE);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(`${path}.tmp`, `${JSON.stringify(records, null, 2)}\n`, 'utf8');
      await rename(`${path}.tmp`, path);
    },
  };
}

/**
 * Staged content of a repository, from git.
 *
 * @param {() => string} root - Absolute repo root.
 * @returns {StagedContentPort} The port.
 */
function stagedContent(root: () => string): StagedContentPort {
  const git = async (...args: string[]): Promise<string> =>
    (await promisify(execFile)('git', args, { cwd: root(), windowsHide: true })).stdout.trim();
  return {
    async read() {
      return {
        tree: await git('write-tree'),
        head: await git('rev-parse', '--verify', '--quiet', 'HEAD').catch(() => ''),
      };
    },
    async wasCommitted(tree) {
      const trees = await git('log', '-g', '-n', REFLOG_DEPTH, '--format=%T', 'HEAD').catch(() => '');
      return trees === '' || trees.split('\n').includes(tree);
    },
  };
}

/**
 * Create the commit approvals of a repository.
 *
 * @param {string | (() => string)} root - Absolute repo root, or getter for the current one.
 * @param {() => Date} [now] - Clock; default the system's.
 * @returns {CommitApprovals} The approvals.
 */
export function createNodeCommitApprovals(
  root: string | (() => string),
  now: () => Date = () => new Date(),
): CommitApprovals {
  const current = typeof root === 'function' ? root : (): string => root;
  return createCommitApprovals({ file: approvalFile(current), staged: stagedContent(current), now });
}
