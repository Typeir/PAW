/**
 * PAW Related Violations Tests
 *
 * @fileoverview Pin which related files get gated and which of their rows
 * clear: only files with a row, rows of any session, never a row the fresh run
 * still reports, a detached gate's row, or anything after a `gate-error`.
 *
 * @module @paw/core/test/application/relatedViolations
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { clearRelated, openRelatedFiles } from '../../src/application/relatedViolations.js';
import type { JudgedFinding, LateGates, RelatedFiles, StorePort, Violation } from '../../src/index.js';
import { scopedStore } from '../support/violations.js';

/**
 * Row with defaults.
 *
 * @param {Partial<Violation>} over - Fields to override.
 * @returns {Violation} The row.
 */
const row = (over: Partial<Violation> = {}): Violation => ({
  id: 1,
  filePath: 'src/a.ts',
  rule: 'missing-test',
  message: 'No test file found',
  indirectFix: true,
  ...over,
});

/**
 * Judged finding that does not block.
 *
 * @param {string} file - File of the finding.
 * @param {string} rule - Rule of the finding.
 * @returns {JudgedFinding} The finding.
 */
const found = (file: string, rule: string): JudgedFinding => ({
  gate: 'g',
  finding: { file, rule, message: 'm' },
  blocks: false,
});

/**
 * Related-file rule that returns fixed files and records what it was asked.
 *
 * @param {readonly string[]} files - Files it names.
 * @returns {RelatedFiles & { asked: string[][] }} The rule.
 */
const relatedTo = (files: readonly string[]): RelatedFiles & { asked: string[][] } => {
  const asked: string[][] = [];
  return {
    asked,
    relatedFiles: async (paths) => {
      asked.push([...paths]);
      return files;
    },
  };
};

/**
 * Store holding these rows, each raised by its own session.
 *
 * @param {readonly [Violation, string | null][]} rows - Rows and their sessions.
 * @returns {Promise<StorePort>} The store.
 */
async function storeWith(rows: readonly [Violation, string | null][]): Promise<StorePort> {
  const store = scopedStore();
  for (const [violation, session] of rows) {
    await store.raise([violation], session);
  }
  return store;
}

describe('openRelatedFiles', () => {
  it('keeps the named files that have a row, once each, and never an edited one', async () => {
    const store = await storeWith([
      [row({ filePath: 'src/a.ts' }), 'A'],
      [row({ id: 2, filePath: 'src/test.test.ts' }), 'B'],
    ]);
    const related = relatedTo(['src/a.ts', 'src/a.ts', 'src/b.ts', 'src/test.test.ts']);
    expect(await openRelatedFiles(store, related, ['src/test.test.ts'])).toEqual(['src/a.ts']);
    expect(related.asked).toEqual([['src/test.test.ts']]);
  });

  it('reads no rows when the gates name nothing new', async () => {
    const store: StorePort = {
      ...scopedStore(),
      outstanding: async () => {
        throw new Error('must not read the store');
      },
    };
    expect(await openRelatedFiles(store, relatedTo(['src/x.test.ts']), ['src/x.test.ts'])).toEqual([]);
  });
});

describe('clearRelated', () => {
  it('resolves the rows of every session that the fresh run no longer reports', async () => {
    const store = await storeWith([
      [row({ id: 1 }), 'A'],
      [row({ id: 2, rule: 'jsdoc' }), 'A'],
      [row({ id: 3 }), null],
      [row({ id: 4, filePath: 'src/other.ts' }), 'B'],
    ]);
    expect(await clearRelated(store, ['src/a.ts'], [found('src/a.ts', 'jsdoc')])).toBe(2);
    expect((await store.outstanding()).map(({ id }) => id)).toEqual([2, 4]);
  });

  it('leaves the rows of detached gates to their queue', async () => {
    const store = await storeWith([[row({ id: 1, rule: 'tsc/TS2305' }), null], [row({ id: 2 }), 'A']]);
    const late: LateGates = {
      request: () => undefined,
      lateRules: async () => (rule) => rule.startsWith('tsc/'),
    };
    expect(await clearRelated(store, ['src/a.ts'], [], late)).toBe(1);
    expect((await store.outstanding()).map(({ id }) => id)).toEqual([1]);
  });

  it('clears nothing after a gate-error, with no file, or with nothing stale', async () => {
    const store = await storeWith([[row(), 'A']]);
    expect(await clearRelated(store, ['src/a.ts'], [found('g', 'gate-error')])).toBe(0);
    expect(await clearRelated(store, [], [])).toBe(0);
    expect(await clearRelated(store, ['src/a.ts'], [found('src/a.ts', 'missing-test')])).toBe(0);
    expect(await store.outstanding()).toHaveLength(1);
  });
});
