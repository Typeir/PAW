/**
 * PAW Recorded Violations Tests
 *
 * @fileoverview Cover `replaceViolations` scope rules and `recheckViolations`:
 * cleared file, unchanged file, remaining indirect finding, gate that throws.
 *
 * @module @paw/core/test/application/recordedViolations
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import {
  recheckViolations,
  replaceViolations,
} from '../../src/application/recordedViolations.js';
import type { GateFinding, GateRunner, Violation } from '../../src/index.js';
import { report, scopedStore } from '../support/violations.js';

/**
 * Violation on a file.
 *
 * @param {string} filePath - Violated file.
 * @param {boolean} [indirectFix] - Whether it only nudges.
 * @returns {Violation} The violation.
 */
const on = (filePath: string, indirectFix = false): Violation => ({
  id: 0,
  filePath,
  rule: 'r',
  message: 'm',
  indirectFix,
});

/**
 * Gates that always report the same findings.
 *
 * @param {GateFinding[]} findings - Findings of one critical gate.
 * @returns {GateRunner} The runner.
 */
const gates = (findings: GateFinding[]): GateRunner => ({
  runForFiles: async () => report(findings),
});

describe('replaceViolations', () => {
  it('clears an escalated violation from any session', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts')], 'A', true);
    await replaceViolations(store, 'B', ['a.ts'], []);
    expect(await store.outstanding()).toEqual([]);
  });

  it('keeps a file escalated while it fails, in the session that saw it last', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts')], 'A', true);
    await replaceViolations(store, 'B', ['a.ts', 'b.ts'], [on('a.ts'), on('b.ts')]);
    expect(store.scopeOf('a.ts')).toEqual(['B']);
    expect(store.scopeOf('b.ts')).toEqual(['B']);
    expect(store.escalatedFrom()).toEqual(['B']);
  });

  it('keeps project scope for a file that still fails, and gives the rest to the session', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts')], null);
    await replaceViolations(store, 'B', ['a.ts', 'b.ts'], [on('a.ts'), on('b.ts')]);
    expect(store.scopeOf('a.ts')).toEqual([null]);
    expect(store.scopeOf('b.ts')).toEqual(['B']);
  });

  it('does not turn a session violation into a project one over a project-scoped lint finding', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts', true)], null);
    await replaceViolations(store, 'B', ['a.ts'], [on('a.ts')]);
    expect(store.scopeOf('a.ts')).toEqual(['B']);
  });

  it('leaves the rows of another session alone', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts')], 'A');
    await replaceViolations(store, 'B', ['a.ts'], []);
    expect(store.scopeOf('a.ts')).toEqual(['A']);
  });

  it('works without a session id', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts')], null);
    await replaceViolations(store, null, ['a.ts'], [on('a.ts')]);
    expect(store.scopeOf('a.ts')).toEqual([null]);
  });
});

describe('recheckViolations', () => {
  it('clears the files that pass and keeps the ones that fail', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts'), on('b.ts')], null);
    const runner = gates([{ file: 'b.ts', rule: 'r', message: 'm' }]);
    expect(await recheckViolations(store, runner, 'B', await store.outstanding())).toEqual(['a.ts']);
    expect((await store.outstanding()).map((v) => v.filePath)).toEqual(['b.ts']);
  });

  it('keeps an indirect finding of a file whose direct one is fixed', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts'), on('a.ts', true)], 'B');
    const runner = gates([{ file: 'a.ts', rule: 'r', message: 'm', indirectFix: true }]);
    expect(await recheckViolations(store, runner, 'B', await store.outstanding())).toEqual(['a.ts']);
    expect(await store.outstanding()).toEqual([on('a.ts', true)]);
  });

  it('turns a row into a nudge when its finding no longer reaches the threshold', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts')], 'B');
    const runner = gates([{ file: 'a.ts', rule: 'r', message: 'm', severity: 'warning' }]);
    expect(await recheckViolations(store, runner, 'B', await store.outstanding())).toEqual(['a.ts']);
    expect(await store.outstanding()).toEqual([on('a.ts', true)]);
  });

  it('records no finding on a file it did not recheck', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts')], 'B');
    const runner = gates([{ file: 'other.ts', rule: 'r', message: 'm' }]);
    await recheckViolations(store, runner, 'B', await store.outstanding());
    expect(await store.outstanding()).toEqual([]);
  });

  it('changes nothing when every file still fails', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts')], 'B');
    const runner = gates([{ file: 'a.ts', rule: 'r', message: 'm' }]);
    expect(await recheckViolations(store, runner, 'B', await store.outstanding())).toEqual([]);
    expect(await store.outstanding()).toHaveLength(1);
  });

  it('changes nothing when a gate throws', async () => {
    const store = scopedStore();
    await store.raise([on('a.ts')], 'B');
    const runner = gates([{ file: 'g', rule: 'gate-error', message: 'kaboom' }]);
    expect(await recheckViolations(store, runner, 'B', await store.outstanding())).toEqual([]);
    expect(await store.outstanding()).toHaveLength(1);
  });
});
