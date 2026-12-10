/**
 * PAW check-tool use-case tests
 *
 * @fileoverview Drive use-case against fake {@link StorePort}. Confirm it
 * fetch session violations and return decision they imply; no database.
 *
 * @module @paw/core/test/application/checkTool
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import type { Violation } from '../../src/domain/violation.js';
import type { GateRunner, StorePort } from '../../src/ports/index.js';
import { report, scopedStore } from '../support/violations.js';
import {
  checkTool,
  type CheckToolRequest,
} from '../../src/application/checkTool.js';

/**
 * Fake store. Return fixed violation list, record session asked about.
 *
 * @param {Violation[]} violations - What `unresolvedFor` returns.
 * @returns {StorePort & { asked: (string | null)[] }} The fake store.
 */
const fakeStore = (
  violations: Violation[],
): StorePort & { asked: (string | null)[] } => {
  const asked: (string | null)[] = [];
  return {
    asked,
    unresolvedFor: async (sessionId) => {
      asked.push(sessionId);
      return violations;
    },
    raise: async () => undefined,
    resolveForFile: async () => 0,
    resolve: async () => 0,
    outstanding: async () => violations,
    prune: async () => 0,
    escalate: async () => 0,
    purgeResolved: async () => 0,
  };
};

const req = (over: Partial<CheckToolRequest> = {}): CheckToolRequest => ({
  sessionId: 'sess-1',
  toolName: 'edit',
  targetPaths: ['src/b.ts'],
  envMatch: null,
  exemptTools: new Set(['read_file']),
  isIgnored: () => false,
  ...over,
});

describe('checkTool on protected paths', () => {
  it('denies a protected target without violations and runs no recheck', async () => {
    let runs = 0;
    const gates = {
      runForFiles: async () => {
        runs += 1;
        throw new Error('not expected');
      },
    };
    const findProtected = async (paths: readonly string[]): Promise<readonly string[]> =>
      paths.filter((path) => path === '.pawignore');
    const deps = { store: fakeStore([]), gates, findProtected };
    const d = await checkTool(deps, req({ targetPaths: ['src/b.ts', '.pawignore'] }));
    expect(d).toEqual({ kind: 'deny', reason: expect.stringContaining('.pawignore') });
    expect((await checkTool(deps, req())).kind).toBe('allow');
    expect(runs).toBe(0);
  });

  it('does not look up the targets of a read-only tool', async () => {
    const findProtected = async (): Promise<readonly string[]> => {
      throw new Error('not expected');
    };
    const d = await checkTool({ store: fakeStore([]), findProtected }, req({ toolName: 'read_file' }));
    expect(d).toEqual({ kind: 'allow' });
  });
});

describe('checkTool', () => {
  it('allows when the store reports no violations, querying the right session', async () => {
    const store = fakeStore([]);
    const d = await checkTool({ store }, req());
    expect(d.kind).toBe('allow');
    expect(new Set(store.asked)).toEqual(new Set(['sess-1']));
  });

  it('denies when the store reports a blocking violation elsewhere', async () => {
    const store = fakeStore([
      { id: 1, filePath: 'src/a.ts', rule: 'jsdoc', message: 'missing', indirectFix: false },
    ]);
    const d = await checkTool({ store }, req({ targetPaths: ['src/b.ts'] }));
    expect(d.kind).toBe('deny');
    if (d.kind === 'deny') expect(d.reason).toContain('src/a.ts');
  });

  it('does not nudge over a file that is now ignored', async () => {
    const store = fakeStore([
      { id: 1, filePath: 'gen/a.ts', rule: 'tsc', message: 'type', indirectFix: true },
    ]);
    const d = await checkTool({ store }, req({ isIgnored: (path) => path.startsWith('gen/') }));
    expect(d).toEqual({ kind: 'allow' });
  });
});

describe('checkTool — escalated violations', () => {
  const bad = { id: 0, filePath: 'src/a.ts', rule: 'jsdoc', message: 'missing', indirectFix: false };

  it('follows the switch off and on again for another session', async () => {
    const store = scopedStore();
    await store.raise([bad], 'A');
    await store.escalate('A');
    const verdict = async (sessionId: string, on: boolean): Promise<string> =>
      (await checkTool({ store, escalates: async () => on }, req({ sessionId }))).kind;
    expect(await verdict('B', true)).toBe('deny');
    expect(await verdict('B', false)).toBe('allow');
    expect(await verdict('A', false)).toBe('deny');
    expect(await verdict('B', true)).toBe('deny');
    expect((await checkTool({ store }, req({ sessionId: 'B' }))).kind).toBe('allow');
  });

  it('reads the switch only when an escalated violation depends on it', async () => {
    const store = scopedStore();
    await store.raise([bad], 'A');
    let reads = 0;
    const escalates = async (): Promise<boolean> => {
      reads += 1;
      return true;
    };
    await checkTool({ store, escalates }, req({ sessionId: 'B' }));
    await store.escalate('A');
    await checkTool({ store, escalates }, req({ sessionId: 'A' }));
    expect(reads).toBe(0);
    await checkTool({ store, escalates }, req({ sessionId: 'B' }));
    expect(reads).toBe(1);
  });
});

describe('checkTool — recheck before a deny', () => {
  const bad = { id: 0, filePath: 'src/a.ts', rule: 'jsdoc', message: 'missing', indirectFix: false };

  /**
   * Gates answering with findings, recording the files they were given.
   *
   * @param findings - Findings of one critical gate.
   */
  const gatesOf = (findings: Parameters<typeof report>[0]): GateRunner & { ran: string[][] } => {
    const ran: string[][] = [];
    return {
      ran,
      runForFiles: async (paths) => {
        ran.push([...paths]);
        return report(findings);
      },
    };
  };

  it('allows and clears the row when the file no longer fails', async () => {
    const store = scopedStore();
    await store.raise([bad], 'sess-1');
    const gates = gatesOf([]);
    expect(await checkTool({ store, gates }, req())).toEqual({ kind: 'allow' });
    expect(gates.ran).toEqual([['src/a.ts']]);
    expect(await store.outstanding()).toEqual([]);
  });

  it('asks the detached gates to run again on the files it cleared', async () => {
    const store = scopedStore();
    await store.raise([bad, { ...bad, filePath: 'src/c.ts' }], 'sess-1');
    const asked: string[][] = [];
    const late = {
      request: (paths: readonly string[]) => void asked.push([...paths]),
      lateRules: async () => () => false,
    };
    const gates = gatesOf([{ file: 'src/c.ts', rule: 'jsdoc', message: 'missing' }]);
    expect((await checkTool({ store, gates, late }, req())).kind).toBe('deny');
    expect(asked).toEqual([['src/a.ts']]);
  });

  it('still denies when the file still fails', async () => {
    const store = scopedStore();
    await store.raise([bad], null);
    const gates = gatesOf([{ file: 'src/a.ts', rule: 'jsdoc', message: 'missing' }]);
    expect((await checkTool({ store, gates }, req())).kind).toBe('deny');
    expect(await store.outstanding()).toHaveLength(1);
  });

  it('runs no gate when the tool is allowed anyway', async () => {
    const store = scopedStore();
    await store.raise([bad], 'sess-1');
    const gates = gatesOf([]);
    await checkTool({ store, gates }, req({ targetPaths: ['src/a.ts'] }));
    expect(gates.ran).toEqual([]);
  });

  it('runs no gate for a secret path, and denies it', async () => {
    const store = scopedStore();
    await store.raise([bad], 'sess-1');
    const gates = gatesOf([]);
    expect((await checkTool({ store, gates }, req({ envMatch: '.env' }))).kind).toBe('deny');
    expect(gates.ran).toEqual([]);
  });
});
