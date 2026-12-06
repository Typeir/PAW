/**
 * @fileoverview Unit tests for daemon per-hook handler. Use inline fake store
 * and minimal fake connector to run translate → decide → translate path:
 * unknown host or unplaceable payload yield bare continue; placeable one flow
 * through handleEvent to allow / deny / block. Real Copilot connector tested
 * end-to-end in cli and daemon tiers.
 *
 * @module @paw/core/test/application/dispatchHook
 */

import { describe, expect, it } from 'vitest';
import {
  dispatchHook,
  type DispatchHookDeps,
  type GateRunner,
  type HostConnector,
  type PawEvent,
  type StorePort,
  type Violation,
} from '../../src/index.js';

const fakeStore = (violations: Violation[] = []): StorePort => ({
  unresolvedFor: async () => violations,
  raise: async () => undefined,
  resolveForFile: async () => 0,
  resolve: async () => 0,
  outstanding: async () => violations,
  prune: async () => 0,
  escalate: async () => 0,
  purgeResolved: async () => 0,
});

const cleanGates: GateRunner = {
  async runForFiles() {
    return {
      timestamp: 't',
      mode: 'changed-only',
      changedFiles: null,
      blockOn: 'critical',
      overall: 'PASS',
      summary: { totalGates: 0, passed: 0, failed: 0, totalFindings: 0, hasCritical: false },
      gates: [],
    };
  },
};

const failingGates: GateRunner = {
  async runForFiles() {
    return {
      timestamp: 't',
      mode: 'changed-only',
      changedFiles: null,
      blockOn: 'critical',
      overall: 'FAIL',
      summary: { totalGates: 1, passed: 0, failed: 1, totalFindings: 1, hasCritical: true },
      gates: [
        {
          gate: 'no-bad',
          passed: false,
          severity: 'critical',
          findings: [{ file: 'src/x.ts', rule: 'no-bad', message: 'BADCODE' }],
          stats: { filesChecked: 1, findingsCount: 1, durationMs: 0 },
        },
      ],
    };
  },
};

/**
 * Minimal connector. Name `tool.pre`/`tool.post`, build matching event from
 * `{ paths }`, tag response kind for assertion.
 */
const testConnector: HostConnector = {
  name: 'test',
  readOnlyTools: ['read_file'],
  eventName: (type) => (type === 'tool.pre' ? 'PRE' : type === 'tool.post' ? 'POST' : null),
  toEvent: (raw): PawEvent | null => {
    const r = raw as { hookEventName?: string; paths?: string[]; tool?: string };
    const paths = r.paths ?? [];
    if (r.hookEventName === 'PRE') {
      return {
        type: 'tool.pre',
        sessionId: 'S',
        toolName: r.tool ?? 'edit',
        targetPaths: paths,
        envMatch: null,
      };
    }
    if (r.hookEventName === 'POST') {
      return { type: 'tool.post', sessionId: 'S', toolName: 'edit', editedPaths: paths, failed: false };
    }
    return null;
  },
  fromResponse: (resp) =>
    resp.kind === 'deny' || resp.kind === 'block'
      ? { kind: resp.kind, reason: resp.reason }
      : { kind: resp.kind },
};

const deps = (over: Partial<DispatchHookDeps> = {}): DispatchHookDeps => ({
  store: fakeStore(),
  isIgnored: () => false,
  gates: cleanGates,
  connectors: { test: testConnector },
  ...over,
});

describe('dispatchHook', () => {
  it('returns a bare continue for an unknown host', async () => {
    expect(await dispatchHook(deps(), { host: 'nope', event: 'tool.pre', payload: {} })).toEqual({
      continue: true,
    });
  });

  it('returns a bare continue when the event has no host name and the payload cannot be placed', async () => {
    expect(
      await dispatchHook(deps(), { host: 'test', event: 'session.start', payload: {} }),
    ).toEqual({ continue: true });
  });

  it('allows a clean pre-tool edit', async () => {
    const r = await dispatchHook(deps(), {
      host: 'test',
      event: 'tool.pre',
      payload: { paths: ['src/other.ts'] },
    });
    expect(r).toEqual({ kind: 'allow' });
  });

  it('allows a read-only tool the handling connector declares, despite a violation elsewhere', async () => {
    const store = fakeStore([
      { id: 1, filePath: 'src/a.ts', rule: 'no-bad', message: 'BADCODE', indirectFix: false },
    ]);
    const r = await dispatchHook(deps({ store }), {
      host: 'test',
      event: 'tool.pre',
      payload: { paths: ['src/other.ts'], tool: 'read_file' },
    });
    expect(r).toEqual({ kind: 'allow' });
  });

  it('blocks a tool another host would call read-only, when this connector does not declare it', async () => {
    const store = fakeStore([
      { id: 1, filePath: 'src/a.ts', rule: 'no-bad', message: 'BADCODE', indirectFix: false },
    ]);
    const r = (await dispatchHook(deps({ store }), {
      host: 'test',
      event: 'tool.pre',
      payload: { paths: ['src/other.ts'], tool: 'Read' },
    })) as { kind: string };
    expect(r.kind).toBe('deny');
  });

  it('denies a pre-tool edit while a violation stands elsewhere', async () => {
    const store = fakeStore([
      { id: 1, filePath: 'src/a.ts', rule: 'no-bad', message: 'BADCODE', indirectFix: false },
    ]);
    const r = (await dispatchHook(deps({ store }), {
      host: 'test',
      event: 'tool.pre',
      payload: { paths: ['src/other.ts'] },
    })) as { kind: string; reason: string };
    expect(r.kind).toBe('deny');
    expect(r.reason).toContain('src/a.ts');
  });

  it('blocks a post-tool edit that fails a gate', async () => {
    const r = (await dispatchHook(deps({ gates: failingGates }), {
      host: 'test',
      event: 'tool.post',
      payload: { paths: ['src/x.ts'] },
    })) as { kind: string; reason: string };
    expect(r.kind).toBe('block');
    expect(r.reason).toContain('BADCODE');
  });
});
