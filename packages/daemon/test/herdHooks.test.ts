/**
 * Herd Hooks Tests
 *
 * @fileoverview Pin the bridge between a herd session's SDK hooks and pawd:
 * each hook relays its canonical event and payload, passes pawd's answer back,
 * and fails open — reporting why, once per distinct reason per run — when pawd
 * gives no answer or the call throws.
 *
 * @module @paw/daemon/test/herdHooks
 */

import { describe, expect, it } from 'vitest';
import type { PawEventType } from '@paw/core';
import { ONCE_PER_RUN, createHerdHooks, oncePerReason } from '../src/application/herdHooks.js';

/**
 * Dispatch fake: record every call, answer with `answer`.
 *
 * @param {unknown} answer - What pawd answers, or a thrower.
 * @returns {{ calls: Array<{ event: PawEventType; payload: Record<string, unknown> }>; dispatch: (event: PawEventType, payload: Record<string, unknown>) => Promise<unknown> }} Recorder.
 */
function recorder(answer: unknown) {
  const calls: Array<{ event: PawEventType; payload: Record<string, unknown> }> = [];
  return {
    calls,
    dispatch: async (event: PawEventType, payload: Record<string, unknown>): Promise<unknown> => {
      calls.push({ event, payload });
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
  };
}

const session = { sessionId: 'member-3' };

describe('createHerdHooks', () => {
  it('relays a pre-tool call and hands pawd answer to the SDK', async () => {
    const deny = { permissionDecision: 'deny', permissionDecisionReason: 'fix src/a.ts first' };
    const r = recorder(deny);
    const hooks = createHerdHooks(r.dispatch, () => undefined, true);
    expect(await hooks.onPreToolUse({ toolName: 'edit', toolArgs: { path: 'src/b.ts' } }, session)).toEqual(deny);
    expect(r.calls).toEqual([
      { event: 'tool.pre', payload: { sessionId: 'member-3', toolName: 'edit', toolArgs: { path: 'src/b.ts' } } },
    ]);
  });

  it('relays a finished tool call as a post-tool edit, and a failed one as failed', async () => {
    const r = recorder({ additionalContext: 'file too long' });
    const hooks = createHerdHooks(r.dispatch, () => undefined, true);
    const input = { toolName: 'edit', toolArgs: { path: 'src/a.ts' } };
    expect(await hooks.onPostToolUse(input, session)).toEqual({ additionalContext: 'file too long' });
    await hooks.onPostToolUseFailure(input, session);
    expect(r.calls.map((c) => [c.event, c.payload.failed])).toEqual([
      ['tool.post', false],
      ['tool.post', true],
    ]);
  });

  it('with gates off relays no post-tool event, but still relays pre-tool for the secrets rule', async () => {
    const r = recorder({ permissionDecision: 'deny', permissionDecisionReason: '.env is blocked' });
    const hooks = createHerdHooks(r.dispatch, () => undefined, false);
    const input = { toolName: 'edit', toolArgs: { path: 'src/a.ts' } };
    expect(await hooks.onPostToolUse(input, session)).toBeUndefined();
    expect(await hooks.onPostToolUseFailure(input, session)).toBeUndefined();
    expect(await hooks.onPreToolUse({ toolName: 'view', toolArgs: { path: '.env' } }, session)).toEqual({
      permissionDecision: 'deny',
      permissionDecisionReason: '.env is blocked',
    });
    expect(r.calls.map((c) => c.event)).toEqual(['tool.pre']);
  });

  it('relays a submitted prompt', async () => {
    const r = recorder({ additionalContext: 'L1' });
    const hooks = createHerdHooks(r.dispatch, () => undefined, true);
    expect(await hooks.onUserPromptSubmitted({ prompt: 'go' }, session)).toEqual({ additionalContext: 'L1' });
    expect(r.calls[0]).toEqual({ event: 'prompt.submitted', payload: { sessionId: 'member-3', prompt: 'go' } });
  });

  it('fails open and says so when pawd gives no answer', async () => {
    const reasons: string[] = [];
    const hooks = createHerdHooks(recorder(null).dispatch, (reason) => reasons.push(reason), true);
    expect(await hooks.onPreToolUse({ toolName: 'edit', toolArgs: {} }, session)).toBeUndefined();
    expect(reasons).toEqual([`tool.pre: pawd gave no answer · allowed without enforcement${ONCE_PER_RUN}`]);
  });

  it('fails open and says so when the call throws', async () => {
    const reasons: string[] = [];
    const hooks = createHerdHooks(recorder(new Error('pipe closed')).dispatch, (reason) => reasons.push(reason), true);
    expect(await hooks.onPostToolUse({ toolName: 'edit', toolArgs: {} }, session)).toBeUndefined();
    expect(reasons).toEqual([`tool.post: Error: pipe closed · allowed without enforcement${ONCE_PER_RUN}`]);
  });

  it('reports each failure reason once per run however many calls hit it', async () => {
    const reasons: string[] = [];
    const hooks = createHerdHooks(recorder(null).dispatch, (reason) => reasons.push(reason), true);
    const input = { toolName: 'edit', toolArgs: { path: 'answers/q.md' } };
    for (let call = 0; call < 50; call += 1) {
      expect(await hooks.onPostToolUse(input, { sessionId: `member-${call % 7}` })).toBeUndefined();
      expect(await hooks.onPreToolUse(input, session)).toBeUndefined();
    }
    expect(reasons).toEqual([
      `tool.post: pawd gave no answer · allowed without enforcement${ONCE_PER_RUN}`,
      `tool.pre: pawd gave no answer · allowed without enforcement${ONCE_PER_RUN}`,
    ]);
  });

  it('starts a fresh tally for each set of hooks, one per run', async () => {
    const reasons: string[] = [];
    for (let run = 0; run < 2; run += 1) {
      const hooks = createHerdHooks(recorder(null).dispatch, (reason) => reasons.push(reason), true);
      await hooks.onPostToolUse({ toolName: 'edit', toolArgs: {} }, session);
      await hooks.onPostToolUse({ toolName: 'edit', toolArgs: {} }, session);
    }
    expect(reasons).toHaveLength(2);
  });
});

describe('oncePerReason', () => {
  it('passes each distinct reason through once, suffixed', () => {
    const seen: string[] = [];
    const sink = oncePerReason((reason) => seen.push(reason));
    sink('a');
    sink('b');
    sink('a');
    expect(seen).toEqual([`a${ONCE_PER_RUN}`, `b${ONCE_PER_RUN}`]);
  });
});
