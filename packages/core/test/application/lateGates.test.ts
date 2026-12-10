/**
 * PAW Late Gates Tests
 *
 * @fileoverview Follow late findings through the queue: recording, rerun of
 * files with open findings, files edited during a run, and runs that fail.
 *
 * @module @paw/core/test/application/lateGates
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it, vi } from 'vitest';
import {
  createLateGates,
  type GateFinding,
  type LateGates,
  type StorePort,
  type Violation,
} from '../../src/index.js';
import { report, scopedStore } from '../support/violations.js';

/**
 * Late-gate queue over one detached gate named `g`, with a store that numbers its rows.
 *
 * @param {(files: readonly string[], run: number) => Promise<GateFinding[]> | GateFinding[]} check - Findings of each run.
 * @param {readonly string[]} [ids] - Detached gate ids.
 * @returns {{ late: LateGates; store: StorePort; runs: string[][]; reasons: string[] }} The queue and what it did.
 */
function harness(
  check: (files: readonly string[], run: number) => Promise<GateFinding[]> | GateFinding[],
  ids: readonly string[] = ['g'],
): { late: LateGates; store: StorePort; runs: string[][]; reasons: string[] } {
  const scoped = scopedStore();
  let next = 1;
  const store: StorePort = {
    ...scoped,
    raise: (rows, sessionId, escalated) =>
      scoped.raise(
        rows.map((row) => ({ ...row, id: next++ })),
        sessionId,
        escalated,
      ),
  };
  const runs: string[][] = [];
  const reasons: string[] = [];
  const late = createLateGates({
    store,
    gates: {
      detachedIds: async () => ids,
      runDetached: async (files) => {
        runs.push([...files]);
        return report(await check(files, runs.length));
      },
    },
    report: (reason) => reasons.push(reason),
  });
  return { late, store, runs, reasons };
}

/**
 * Finding of rule `r` on a file.
 *
 * @param {string} file - The file.
 * @param {Partial<GateFinding>} [over] - Fields to override.
 * @returns {GateFinding} The finding.
 */
const on = (file: string, over: Partial<GateFinding> = {}): GateFinding => ({
  file,
  rule: 'r',
  message: 'm',
  ...over,
});

/**
 * File and rule of each unresolved row.
 *
 * @param {StorePort} store - The store.
 * @returns {Promise<string[]>} `file rule` per row.
 */
const open = async (store: StorePort): Promise<string[]> =>
  (await store.outstanding()).map((row) => `${row.filePath} ${row.rule}`);

describe('createLateGates', () => {
  it('records findings on the requested files as project-scoped nudges under the gate id', async () => {
    const { late, store } = harness(() => [
      on('a.ts', { line: 3 }),
      on('a.ts', { rule: 'g/own' }),
      on('elsewhere.ts'),
    ]);
    late.request(['a.ts']);
    await vi.waitFor(async () => expect(await open(store)).toEqual(['a.ts g/r', 'a.ts g/own']));
    const [first] = await store.unresolvedFor(null);
    expect(first).toMatchObject({ message: 'm (line 3)', indirectFix: true });
  });

  it('runs open files again, so a finding fixed through another file clears', async () => {
    const { late, store, runs } = harness((_, run) => (run === 1 ? [on('a.ts')] : []));
    late.request(['a.ts']);
    await vi.waitFor(async () => expect(await open(store)).toEqual(['a.ts g/r']));
    late.request(['b.ts']);
    await vi.waitFor(async () => expect(await open(store)).toEqual([]));
    expect(runs).toEqual([['a.ts'], ['b.ts', 'a.ts']]);
  });

  it('leaves the rows of inline gates and blocking rows alone', async () => {
    const { late, store, runs } = harness(() => []);
    const row: Violation = { id: 0, filePath: 'a.ts', rule: 'other/r', message: 'm', indirectFix: true };
    await store.raise([row, { ...row, rule: 'g/r', indirectFix: false }], null);
    late.request(['a.ts']);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    late.request(['b.ts']);
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    expect(await open(store)).toEqual(['a.ts other/r', 'a.ts g/r']);
  });

  it('drops the result for a file edited during the run and covers it in one more run', async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { late, store, runs } = harness(async (_, run) => {
      if (run === 1) {
        await held;
        return [on('a.ts', { rule: 'stale' }), on('b.ts')];
      }
      return [on('a.ts', { rule: 'fresh' }), on('b.ts')];
    });
    late.request(['a.ts', 'b.ts']);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    late.request(['a.ts']);
    late.request(['a.ts']);
    release();
    await vi.waitFor(async () => expect(await open(store)).toContain('a.ts g/fresh'));
    expect((await open(store)).sort()).toEqual(['a.ts g/fresh', 'b.ts g/r']);
    expect(runs).toEqual([['a.ts', 'b.ts'], ['a.ts', 'b.ts']]);
  });

  it('keeps the rows and says why when a gate throws', async () => {
    const { late, store, reasons } = harness((_, run) =>
      run === 1 ? [on('a.ts')] : [on('g', { rule: 'gate-error', message: 'kaboom' })],
    );
    late.request(['a.ts']);
    await vi.waitFor(async () => expect(await open(store)).toEqual(['a.ts g/r']));
    late.request(['b.ts']);
    await vi.waitFor(() => expect(reasons).toEqual(['gate g did not run: kaboom']));
    expect(await open(store)).toEqual(['a.ts g/r']);
  });

  it('survives a run that rejects', async () => {
    const { late, store, reasons } = harness((_, run) => {
      if (run === 1) {
        throw new Error('disk full');
      }
      return [on('a.ts')];
    });
    late.request(['a.ts']);
    await vi.waitFor(() =>
      expect(reasons).toEqual(['detached gates recorded nothing: Error: disk full']),
    );
    late.request(['a.ts']);
    await vi.waitFor(async () => expect(await open(store)).toEqual(['a.ts g/r']));
  });

  it('owns the rules recorded under a detached gate id, and no other', async () => {
    const isLate = await harness(() => [], ['tsc', 'lint']).late.lateRules();
    expect(['tsc/TS2305', 'lint/no-x', 'missing-test', 'tscx/r'].map(isLate)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it('runs nothing without a detached gate or a file', async () => {
    const none = harness(() => [], []);
    none.late.request(['a.ts']);
    const empty = harness(() => []);
    empty.late.request([]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect([...none.runs, ...empty.runs]).toEqual([]);
  });
});
