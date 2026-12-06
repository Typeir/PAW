/**
 * PAW In-Memory Store Tests
 *
 * @fileoverview Cover raise violations, session vs project scope visibility,
 * resolve by file in one session and at project scope, and id assign.
 * `memoryStore.ts` hit 100%.
 *
 * @module @paw/adapters/test/store/memoryStore
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import type { Violation } from '@paw/core';
import { createMemoryStore } from '../../src/store/memoryStore.js';

const v = (over: Partial<Violation> = {}): Violation => ({
  id: 0,
  filePath: 'src/a.ts',
  rule: 'jsdoc',
  message: 'missing',
  indirectFix: false,
  ...over,
});

describe('createMemoryStore', () => {
  it('returns session-scoped violations and assigns ids', async () => {
    const store = createMemoryStore();
    await store.raise([v(), v({ filePath: 'src/b.ts' })], 'sess-1');

    const rows = await store.unresolvedFor('sess-1');
    expect(rows.map((r) => r.filePath)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(rows.map((r) => r.id)).toEqual([1, 2]);
  });

  it('makes project-scoped violations visible to every session', async () => {
    const store = createMemoryStore();
    await store.raise([v()], null);
    expect((await store.unresolvedFor('any-session')).length).toBe(1);
    expect((await store.unresolvedFor(null)).length).toBe(1);
  });

  it('hides another session’s violations', async () => {
    const store = createMemoryStore();
    await store.raise([v()], 'sess-1');
    expect((await store.unresolvedFor('sess-2')).length).toBe(0);
  });

  it('resolves a file within a session and reports the count', async () => {
    const store = createMemoryStore();
    await store.raise([v(), v({ filePath: 'src/b.ts' })], 'sess-1');
    expect(await store.resolveForFile('src/a.ts', 'sess-1')).toBe(1);
    const rows = await store.unresolvedFor('sess-1');
    expect(rows.map((r) => r.filePath)).toEqual(['src/b.ts']);
  });

  it('resolves project-scoped violations when asked with a null session', async () => {
    const store = createMemoryStore();
    await store.raise([v()], null);
    await store.raise([v()], 'sess-1');
    expect(await store.resolveForFile('src/a.ts', null)).toBe(1);
    expect((await store.unresolvedFor('sess-1')).length).toBe(1);
  });

  it('lists outstanding violations across every session', async () => {
    const store = createMemoryStore();
    await store.raise([v()], 'sess-1');
    await store.raise([v({ filePath: 'src/b.ts' })], 'sess-2');
    await store.raise([v({ filePath: 'src/c.ts' })], null);
    expect((await store.outstanding()).map((r) => r.filePath)).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
  });

  it('prunes one file across all sessions, then all remaining', async () => {
    const store = createMemoryStore();
    await store.raise([v()], 'sess-1');
    await store.raise([v()], 'sess-2');
    await store.raise([v({ filePath: 'src/b.ts' })], null);
    expect(await store.prune('src/a.ts')).toBe(2);
    expect((await store.outstanding()).map((r) => r.filePath)).toEqual(['src/b.ts']);
    expect(await store.prune(null)).toBe(1);
    expect(await store.outstanding()).toEqual([]);
  });

  it('resolves single rows by id, whatever their session', async () => {
    const store = createMemoryStore();
    await store.raise([v(), v({ filePath: 'src/b.ts' })], 'sess-1');
    await store.raise([v({ filePath: 'src/c.ts' })], null);
    const ids = (await store.outstanding()).map((r) => r.id);
    expect(await store.resolve([])).toBe(0);
    expect(await store.resolve([ids[0], ids[2], 999])).toBe(2);
    expect(await store.resolve([ids[0]])).toBe(0);
    expect((await store.outstanding()).map((r) => r.filePath)).toEqual(['src/b.ts']);
  });

  it('escalates the direct violations of one session', async () => {
    const store = createMemoryStore();
    await store.raise([v(), v({ filePath: 'src/lint.ts', indirectFix: true })], 'sess-1');
    await store.raise([v({ filePath: 'src/b.ts' })], 'sess-2');
    await store.raise([v({ filePath: 'src/fixed.ts' })], 'sess-1');
    await store.resolveForFile('src/fixed.ts', 'sess-1');
    expect(await store.escalate('sess-1')).toBe(1);
    expect((await store.unresolvedFor('sess-3', true)).map((r) => r.filePath)).toEqual(['src/a.ts']);
    expect((await store.unresolvedFor(null, true)).map((r) => r.filePath)).toEqual(['src/a.ts']);
    expect(await store.unresolvedFor('sess-3')).toEqual([]);
    expect((await store.unresolvedFor('sess-1')).map((r) => r.filePath)).toEqual(['src/a.ts', 'src/lint.ts']);
    expect(await store.escalate('sess-1')).toBe(0);
  });

  it('clears escalated violations with the project scope, not with another session', async () => {
    const store = createMemoryStore();
    await store.raise([v()], 'sess-1');
    await store.escalate('sess-1');
    await store.raise([v({ filePath: 'src/b.ts' })], null, true);
    expect(await store.unresolvedFor(null)).toEqual([]);
    expect(await store.unresolvedFor('sess-2', true)).toHaveLength(2);
    expect(await store.resolveForFile('src/a.ts', 'sess-2')).toBe(0);
    expect(await store.resolveForFile('src/a.ts', null)).toBe(1);
    expect(await store.resolveForFile('src/b.ts', null)).toBe(1);
    expect(await store.outstanding()).toEqual([]);
  });

  it('purges what was resolved before the retention, and nothing unresolved', async () => {
    let now = 0;
    const store = createMemoryStore(() => now);
    await store.raise([v()], 'sess-1');
    await store.prune(null);
    await store.raise([v({ filePath: 'src/open.ts' })], 'sess-1');
    now = 30 * 86_400_000;
    expect(await store.purgeResolved(30)).toBe(0);
    now += 1;
    expect(await store.purgeResolved(30)).toBe(1);
    expect(await store.outstanding()).toHaveLength(1);
  });
});
