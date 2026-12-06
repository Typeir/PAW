/**
 * PAW Node Commit Approvals Tests
 *
 * @fileoverview Cover the approvals over a real git repository and file: content
 * before the first commit, use by a real commit, and every unreadable state.
 *
 * @module @paw/adapters/test/gate/nodeCommitApprovals
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { APPROVALS_FILE, type HealthReport } from '@paw/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createNodeCommitApprovals } from '../../src/gate/nodeCommitApprovals.js';

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'paw-approvals-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const git = (...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@x', ...args], {
    cwd: root,
    encoding: 'utf8',
  }).trim();

/**
 * Write and stage a file.
 *
 * @param text - File text.
 */
const stage = (text: string): void => {
  writeFileSync(path.join(root, 'a.ts'), text);
  git('add', 'a.ts');
};

/**
 * Report of a commit run of one approvable gate.
 *
 * @param approved - Whether the operator's approval passed it.
 */
const report = (approved: boolean): HealthReport =>
  ({
    overall: approved ? 'PASS' : 'FAIL',
    gates: [
      {
        gate: 'weak',
        passed: approved,
        severity: 'critical',
        findings: approved ? [] : [{ file: 'a.ts', rule: 'skip', message: 'm' }],
        approvable: true,
        approved,
      },
    ],
  }) as unknown as HealthReport;

describe('createNodeCommitApprovals', () => {
  it('covers one commit of the staged content, the first commit included', async () => {
    git('init', '-q');
    const approvals = createNodeCommitApprovals(() => root);
    for (const [text, parent] of [['one', ''], ['two', 'HEAD']]) {
      stage(text);
      const [request] = (await approvals.settle(report(false))).asked;
      expect(request).toMatchObject({
        tree: git('write-tree'),
        head: parent === '' ? '' : git('rev-parse', parent),
      });
      expect((await approvals.approve(request.id)).ok).toBe(true);
      stage('changed');
      expect((await approvals.approvedGates()).size).toBe(0);
      stage(text);
      expect([...(await approvals.approvedGates())]).toEqual(['weak']);
      await approvals.settle(report(true));
      git('commit', '-qm', text);
    }
    git('reset', '-q', '--soft', 'HEAD~1');
    expect((await approvals.approvedGates()).size).toBe(0);
    expect((await approvals.list()).map(({ state }) => state)).toEqual(['used', 'used']);
    expect(readdirSync(path.join(root, '.paw'))).toEqual(['approvals.json']);
  });

  it('counts an approval as spent once used when there is no reflog', async () => {
    git('init', '-q');
    stage('one');
    const approvals = createNodeCommitApprovals(root);
    const [request] = (await approvals.settle(report(false))).asked;
    await approvals.approve(request.id);
    await approvals.settle(report(true));
    expect((await approvals.approvedGates()).size).toBe(0);
  });

  it('ends an approval by the clock it is given', async () => {
    git('init', '-q');
    stage('one');
    const [request] = (await createNodeCommitApprovals(root).settle(report(false))).asked;
    await createNodeCommitApprovals(root).approve(request.id);
    const late = createNodeCommitApprovals(root, () => new Date(Date.now() + 15 * 60_000 + 1000));
    expect((await late.approvedGates()).size).toBe(0);
    expect((await late.list())[0].state).toBe('expired');
  });

  it('rejects a file it cannot read as a list, and leaves it alone', async () => {
    const file = path.join(root, APPROVALS_FILE);
    mkdirSync(path.dirname(file));
    writeFileSync(file, '{}');
    await expect(createNodeCommitApprovals(root).list()).rejects.toThrow('must hold a list');
    await expect(createNodeCommitApprovals(root).settle(report(false))).rejects.toThrow('must hold a list');
    expect(readFileSync(file, 'utf8')).toBe('{}');
    rmSync(file);
    mkdirSync(file);
    await expect(createNodeCommitApprovals(root).list()).rejects.toThrow();
  });
});
