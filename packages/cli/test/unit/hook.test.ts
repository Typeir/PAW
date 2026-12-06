/**
 * @fileoverview Unit tests for thin hook bridge. Inject RPC call, pin client
 * logic: forward valid payload, write daemon answer; start a pawd and ask again
 * when none or another one answers; no answer become bare continue; malformed or
 * non-object payload send empty; any throw around the call become bare continue
 * and exit 0. `hook.js` reach 100%.
 *
 * @module @paw/cli/test/unit/hook
 */

import { describe, expect, it } from 'vitest';
import type { PawdReply } from '@paw/daemon/rpcClient';
import {
  failOpen,
  hookRequest,
  hookRoot,
  runHook,
  type HookIo,
  type HookOptions,
} from '../../src/application/hook.js';

const io = (stdin: string): HookIo & { out: string[] } => {
  const out: string[] = [];
  return { out, readStdin: async () => stdin, writeStdout: (t) => out.push(t) };
};

/** Fake RPC call. Record params and demands it get. Give one reply per call. */
const fakeAsk = (...replies: PawdReply[]) => {
  const params: unknown[] = [];
  const demands: unknown[] = [];
  const ask: typeof import('@paw/daemon').askPawd = async (_s, _t, _m, p, demand) => {
    params.push(p);
    demands.push(demand);
    return replies[params.length - 1];
  };
  return { ask, params, demands };
};

const answer = (result: unknown, stale = false): PawdReply => ({ kind: 'answer', result, stale });

const base = (io_: HookIo, ask: HookOptions['ask']): HookOptions => ({
  host: 'copilot',
  event: 'tool.pre',
  socketPath: 'sock',
  tokenPath: 'tok',
  io: io_,
  ask,
});

describe('hookRequest', () => {
  it('reads host and event, as two words or one', () => {
    expect(hookRequest(['--claude', 'tool.pre'])).toEqual({ host: 'claude', event: 'tool.pre' });
    expect(hookRequest(['--copilot=tool.post'])).toEqual({ host: 'copilot', event: 'tool.post' });
  });

  it('refuses a command without a host or an event', () => {
    expect(() => hookRequest([])).toThrow('paw hook needs a host and event');
    expect(() => hookRequest(['--claude'])).toThrow('paw hook needs a host and event');
  });
});

describe('hookRoot', () => {
  it('takes the project Claude Code names, whatever directory the hook runs in', () => {
    expect(hookRoot('claude', '/repo/src', '/repo')).toBe('/repo');
  });

  it('takes the working directory when Claude Code names none, and for other hosts', () => {
    expect(hookRoot('claude', '/repo', undefined)).toBe('/repo');
    expect(hookRoot('claude', '/repo', '')).toBe('/repo');
    expect(hookRoot('copilot', '/repo', '/other')).toBe('/repo');
  });
});

describe('runHook (thin client)', () => {
  it('forwards a valid payload and writes the daemon answer', async () => {
    const seam = io(JSON.stringify({ toolName: 'edit' }));
    const f = fakeAsk(answer({ continue: true, decision: 'block' }));
    await runHook(base(seam, f.ask));
    expect(JSON.parse(seam.out[0])).toEqual({ continue: true, decision: 'block' });
    expect(f.params[0]).toMatchObject({ host: 'copilot', event: 'tool.pre', payload: { toolName: 'edit' } });
  });

  it('fails open to continue when pawd answers with nothing', async () => {
    const seam = io('{}');
    await runHook(base(seam, fakeAsk(answer(null)).ask));
    expect(JSON.parse(seam.out[0])).toEqual({ continue: true });
  });

  it('asks once and starts nothing while a current pawd answers', async () => {
    const f = fakeAsk(answer({}));
    let starts = 0;
    const start = async (): Promise<void> => {
      starts += 1;
    };
    await runHook({ ...base(io('{}'), f.ask), install: 'I', start });
    expect(starts).toBe(0);
    expect(f.demands).toEqual([{ install: 'I', acceptStale: false }]);
  });

  it.each(['absent', 'stale'] as const)('starts a pawd when the first is %s, and asks again', async (kind) => {
    const seam = io('{"a":1}');
    const f = fakeAsk({ kind }, answer({ decision: 'block' }));
    const warned: string[] = [];
    let starts = 0;
    const start = async (): Promise<void> => {
      starts += 1;
    };
    await runHook({ ...base(seam, f.ask), install: 'I', start, warn: (reason) => warned.push(reason) });
    expect(starts).toBe(1);
    expect(JSON.parse(seam.out[0])).toEqual({ decision: 'block' });
    expect(f.params[1]).toEqual(f.params[0]);
    expect(f.demands[1]).toEqual({ install: 'I', acceptStale: true });
    expect(warned).toEqual([]);
  });

  it('reports a pawd that still runs other code, and uses its answer', async () => {
    const seam = io('{}');
    const warned: string[] = [];
    const f = fakeAsk({ kind: 'stale' }, answer({ decision: 'block' }, true));
    await runHook({ ...base(seam, f.ask), start: async () => undefined, warn: (r) => warned.push(r) });
    expect(JSON.parse(seam.out[0])).toEqual({ decision: 'block' });
    expect(warned).toEqual([expect.stringContaining('paw daemon restart')]);
  });

  it('fails open and says why when no pawd answers or the call fails', async () => {
    const warned: string[] = [];
    const warn = (reason: string): void => void warned.push(reason);
    const start = async (): Promise<void> => undefined;
    for (const f of [
      fakeAsk({ kind: 'absent' }, { kind: 'absent' }),
      fakeAsk({ kind: 'failed', reason: 'too slow' }),
    ]) {
      const seam = io('{}');
      await runHook({ ...base(seam, f.ask), start, warn });
      expect(JSON.parse(seam.out[0])).toEqual({ continue: true });
    }
    expect(warned).toEqual([
      'no pawd answers · allowed without enforcement',
      'too slow · allowed without enforcement',
    ]);
  });

  it('asks the real client when none is injected, and needs no reporter', async () => {
    const seam = io('{}');
    await runHook(base(seam, undefined));
    expect(JSON.parse(seam.out[0])).toEqual({ continue: true });
  });

  it('sends an empty payload for a malformed body', async () => {
    const seam = io('not json');
    const f = fakeAsk(answer({ continue: true }));
    await runHook(base(seam, f.ask));
    expect((f.params[0] as { payload: unknown }).payload).toEqual({});
  });

  it('sends an empty payload for a non-object body', async () => {
    const seam = io('42');
    const f = fakeAsk(answer({ continue: true }));
    await runHook(base(seam, f.ask));
    expect((f.params[0] as { payload: unknown }).payload).toEqual({});
  });
});

describe('failOpen', () => {
  const sink = () => {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, writeStdout: (t: string) => out.push(t), writeStderr: (t: string) => err.push(t) };
  };

  it('returns the exit code of the invocation and writes nothing of its own', async () => {
    const s = sink();
    expect(await failOpen(async () => 0, s)).toBe(0);
    expect(s.out).toEqual([]);
    expect(s.err).toEqual([]);
  });

  it('turns a thrown error into do-nothing output, exit 0, and the reason on stderr', async () => {
    const s = sink();
    const code = await failOpen(async () => {
      throw new Error('lock file unreadable');
    }, s);
    expect(code).toBe(0);
    expect(s.out).toEqual([JSON.stringify({ continue: true })]);
    expect(s.err.join('')).toContain('lock file unreadable');
    expect(s.err.join('')).toContain('allowed without enforcement');
  });

  it('names a thrown non-error value', async () => {
    const s = sink();
    expect(
      await failOpen(async () => {
        throw 'socket gone';
      }, s),
    ).toBe(0);
    expect(s.err.join('')).toContain('socket gone');
  });
});
