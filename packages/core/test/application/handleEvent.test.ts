/**
 * PAW Event Router Tests
 *
 * @fileoverview Route each canonical event through router against fake
 * store: pre-tool allow, allow-with-nudge, deny, ignored-path allow, prompt L1
 * context and empty and absent forms, and non-acting event. Cover
 * `handleEvent.ts` to 100%.
 *
 * @module @paw/core/test/application/handleEvent
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import type { Violation } from '../../src/domain/violation.js';
import type { PawEvent } from '../../src/domain/event.js';
import type { GateRunner, StorePort } from '../../src/ports/index.js';
import {
  handleEvent,
  type HandleDeps,
} from '../../src/application/handleEvent.js';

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
          findings: [{ file: 'src/b.ts', rule: 'no-bad', message: 'BADCODE' }],
          stats: { filesChecked: 1, findingsCount: 1, durationMs: 0 },
        },
      ],
    };
  },
};

const toolPost = (): PawEvent => ({
  type: 'tool.post',
  sessionId: 'sess-1',
  toolName: 'edit',
  editedPaths: ['src/b.ts'],
  failed: false,
});

const store = (violations: Violation[]): StorePort => ({
  unresolvedFor: async () => violations,
  raise: async () => undefined,
  resolveForFile: async () => 0,
  resolve: async () => 0,
  outstanding: async () => violations,
  prune: async () => 0,
  escalate: async () => 0,
  purgeResolved: async () => 0,
});

const deps = (over: Partial<HandleDeps> = {}): HandleDeps => ({
  store: store([]),
  exemptTools: new Set(['read_file']),
  isIgnored: () => false,
  ...over,
});

const toolPre = (over: Partial<Extract<PawEvent, { type: 'tool.pre' }>> = {}): PawEvent => ({
  type: 'tool.pre',
  sessionId: 'sess-1',
  toolName: 'edit',
  targetPaths: ['src/b.ts'],
  envMatch: null,
  ...over,
});

const direct: Violation = {
  id: 1,
  filePath: 'src/a.ts',
  rule: 'jsdoc',
  message: 'missing',
  indirectFix: false,
};
const indirect: Violation = { ...direct, indirectFix: true, message: 'missing test' };

describe('handleEvent', () => {
  it('allows a clean pre-tool event', async () => {
    expect(await handleEvent(toolPre(), deps())).toEqual({ kind: 'allow' });
  });

  it('allows with a nudge when only indirect violations remain', async () => {
    const r = await handleEvent(toolPre(), deps({ store: store([indirect]) }));
    expect(r.kind).toBe('allow');
    if (r.kind === 'allow') expect(r.additionalContext).toContain('missing test');
  });

  it('denies when a direct violation stands elsewhere', async () => {
    const r = await handleEvent(toolPre(), deps({ store: store([direct]) }));
    expect(r).toEqual({ kind: 'deny', reason: expect.stringContaining('src/a.ts') });
  });

  it('normalises an absolute target so fixing the violated file is allowed', async () => {
    const r = await handleEvent(
      toolPre({ targetPaths: ['C:/repo/src/a.ts'] }),
      deps({ store: store([direct]), toRelative: (p) => p.replace('C:/repo/', '') }),
    );
    expect(r).toEqual({ kind: 'allow' });
  });

  it('allows when every targeted path is pawignored', async () => {
    const r = await handleEvent(
      toolPre({ targetPaths: ['dist/x.js'] }),
      deps({ store: store([direct]), isIgnored: () => true }),
    );
    expect(r).toEqual({ kind: 'allow' });
  });

  it('injects L1 context on a prompt when a loader is present', async () => {
    const r = await handleEvent(
      { type: 'prompt.submitted', sessionId: 's', prompt: 'hi' },
      deps({ loadL1: async () => 'recent decisions…' }),
    );
    expect(r).toEqual({ kind: 'context', additionalContext: 'recent decisions…' });
  });

  it('is a noop when the L1 loader returns nothing', async () => {
    const r = await handleEvent(
      { type: 'prompt.submitted', sessionId: 's', prompt: 'hi' },
      deps({ loadL1: async () => '' }),
    );
    expect(r).toEqual({ kind: 'noop' });
  });

  it('is a noop for a prompt with no L1 loader', async () => {
    const r = await handleEvent(
      { type: 'prompt.submitted', sessionId: 's', prompt: 'hi' },
      deps(),
    );
    expect(r).toEqual({ kind: 'noop' });
  });

  it('runs the detector on a post-tool event when a runner is present', async () => {
    const r = await handleEvent(toolPost(), deps({ gates: failingGates }));
    expect(r).toEqual({ kind: 'block', reason: expect.stringContaining('BADCODE') });
  });

  it('hands the edited paths to the detached gates when there are some', async () => {
    const asked: string[][] = [];
    await handleEvent(
      toolPost(),
      deps({
        gates: failingGates,
        late: { request: (paths) => void asked.push([...paths]), lateRules: async () => () => false },
      }),
    );
    expect(asked).toHaveLength(1);
  });

  it('hands the related-file rules to the detector', async () => {
    const asked: string[][] = [];
    await handleEvent(
      toolPost(),
      deps({
        gates: failingGates,
        related: {
          relatedFiles: async (paths) => {
            asked.push([...paths]);
            return [];
          },
        },
      }),
    );
    expect(asked).toHaveLength(1);
  });

  it('is a noop for a post-tool event with no gate runner', async () => {
    expect(await handleEvent(toolPost(), deps())).toEqual({ kind: 'noop' });
  });

  it('escalates on a session end when the switch is on, and not without one', async () => {
    const escalated: string[] = [];
    const recording = {
      ...store([]),
      escalate: async (sessionId: string) => escalated.push(sessionId),
    };
    const end: PawEvent = { type: 'session.end', sessionId: 's', reason: 'user_exit' };
    expect(await handleEvent(end, deps({ store: recording }))).toEqual({ kind: 'noop' });
    expect(escalated).toEqual([]);
    await handleEvent(end, deps({ store: recording, escalates: async () => true }));
    expect(escalated).toEqual(['s']);
  });

  it('runs no gate after a read-only tool, since it edited nothing', async () => {
    const asked: string[] = [];
    const r = await handleEvent(
      { ...toolPost(), toolName: 'read_file' } as PawEvent,
      deps({
        gates: {
          runForFiles: async (paths) => {
            asked.push('gates');
            return failingGates.runForFiles(paths);
          },
        },
        late: { request: () => asked.push('late'), lateRules: async () => () => false },
      }),
    );
    expect(r).toEqual({ kind: 'noop' });
    expect(asked).toEqual([]);
  });

  it('is a noop for events it does not act on yet', async () => {
    const r = await handleEvent(
      { type: 'session.start', sessionId: 's', source: 'startup' },
      deps(),
    );
    expect(r).toEqual({ kind: 'noop' });
  });
});
