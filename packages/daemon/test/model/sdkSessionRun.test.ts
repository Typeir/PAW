/**
 * @fileoverview Cover {@link createSdkSessionRun}: it open agentic session on
 * shared client with model, provider block, working directory, tools resolved
 * from request canonical grant, and injected permission handler; return reply
 * content with token usage egress record for that session; always disconnect
 * session; abort a session whose send timed out; and throw when no usage seen. Test with fake client and pre-seeded
 * usage map, so Copilot runtime stay out of unit tier.
 *
 * @module @paw/daemon/test/model/sdkSessionRun
 */

import { describe, expect, it, vi } from 'vitest';
import {
  abortAfter,
  createSdkSessionRun,
  type AgentToolConfig,
  type SdkClientLike,
  type SdkSessionLike,
} from '../../src/infrastructure/model/sdkSessionRun.js';
import type { TokenUsage } from '../../src/infrastructure/model/providerUsage.js';

const PROVIDER = { type: 'openai', baseUrl: 'https://api.deepseek.com' } as const;
const approveAll = (): string => 'approved';
const herdHooks = { onPreToolUse: async () => undefined };
const AGENT: AgentToolConfig = {
  workingDirectory: '/repo',
  safemode: false,
  onPermissionRequest: approveAll,
  hooks: herdHooks,
};

/**
 * Client whose every session is the given fake, with recording abort and disconnect.
 *
 * @param {Partial<SdkSessionLike> & { sessionId: string }} session - Session overrides.
 * @returns {object} Client, its createSession spy, and the session's abort and disconnect spies.
 */
function fakeClient(session: Partial<SdkSessionLike> & { sessionId: string }): {
  client: SdkClientLike;
  abort: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  createSession: ReturnType<typeof vi.fn>;
} {
  const disconnect = vi.fn(async () => undefined);
  const abort = vi.fn(session.abort ?? (async () => undefined));
  const full: SdkSessionLike = {
    sessionId: session.sessionId,
    sendAndWait: session.sendAndWait ?? (async () => ({ data: { content: 'ok' } })),
    abort,
    disconnect,
  };
  const createSession = vi.fn(async () => full);
  return { client: { createSession }, abort, disconnect, createSession };
}

const TIMEOUT = 'Timeout after 600000ms waiting for session.idle';

describe('createSdkSessionRun', () => {
  it('runs an agentic completion under the working directory, publishes the output cap for the egress, then clears it', async () => {
    const usage = new Map<string, TokenUsage>([['s1', { inputTokens: 11, outputTokens: 4 }]]);
    const maxTokens = new Map<string, number>();
    let capDuringSend: number | undefined;
    const { client, disconnect, createSession } = fakeClient({
      sessionId: 's1',
      sendAndWait: async () => {
        capDuringSend = maxTokens.get('s1');
        return { data: { content: 'a monster stirs' } };
      },
    });

    const run = createSdkSessionRun(client, PROVIDER, usage, maxTokens, AGENT);
    const result = await run({ model: 'deepseek-chat', prompt: 'Describe a monster.', maxOutputTokens: 8192 });

    expect(result).toEqual({ content: 'a monster stirs', inputTokens: 11, outputTokens: 4 });
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'deepseek-chat',
        provider: { type: 'openai', baseUrl: 'https://api.deepseek.com' },
        workingDirectory: '/repo',
        availableTools: ['builtin:*'],
        excludedTools: ['builtin:semantic_code_search'],
        onPermissionRequest: approveAll,
        hooks: herdHooks,
      }),
    );
    expect(capDuringSend).toBe(8192);
    expect(maxTokens.has('s1')).toBe(false);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(usage.has('s1')).toBe(false);
  });

  it('resolves the request grant under safemode into the session allow and deny lists', async () => {
    const usage = new Map<string, TokenUsage>([['s4', { inputTokens: 2, outputTokens: 1 }]]);
    const maxTokens = new Map<string, number>();
    const { client, createSession } = fakeClient({ sessionId: 's4' });
    const safe: AgentToolConfig = { ...AGENT, safemode: true };

    const run = createSdkSessionRun(client, PROVIDER, usage, maxTokens, safe);
    await run({ model: 'm', prompt: 'p', availableTools: ['read', 'edit'] });

    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        availableTools: ['builtin:view', 'builtin:edit'],
        excludedTools: [
          'builtin:semantic_code_search',
          'builtin:powershell',
          'builtin:list_powershell',
          'builtin:read_powershell',
          'builtin:stop_powershell',
          'builtin:bash',
        ],
      }),
    );
  });

  it('maps request system sections into a customize systemMessage of replace actions', async () => {
    const usage = new Map<string, TokenUsage>([['s5', { inputTokens: 1, outputTokens: 1 }]]);
    const maxTokens = new Map<string, number>();
    const { client, createSession } = fakeClient({ sessionId: 's5' });

    const run = createSdkSessionRun(client, PROVIDER, usage, maxTokens, AGENT);
    await run({ model: 'm', prompt: 'p', systemSections: { identity: 'you caveman', safety: 'no leak secret' } });

    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        systemMessage: {
          mode: 'customize',
          sections: {
            identity: { action: 'replace', content: 'you caveman' },
            safety: { action: 'replace', content: 'no leak secret' },
          },
        },
      }),
    );
  });

  it('publishes no cap when the request names no maxOutputTokens', async () => {
    const usage = new Map<string, TokenUsage>([['s2', { inputTokens: 1, outputTokens: 0 }]]);
    const maxTokens = new Map<string, number>();
    let capDuringSend: number | undefined = -1;
    const { client } = fakeClient({
      sessionId: 's2',
      sendAndWait: async () => {
        capDuringSend = maxTokens.get('s2');
        return undefined;
      },
    });
    const run = createSdkSessionRun(client, PROVIDER, usage, maxTokens, AGENT);
    expect(await run({ model: 'm', prompt: 'p' })).toEqual({ content: '', inputTokens: 1, outputTokens: 0 });
    expect(capDuringSend).toBeUndefined();
  });

  it('throws, but still disconnects and clears the cap, when no usage was recorded', async () => {
    const usage = new Map<string, TokenUsage>();
    const maxTokens = new Map<string, number>();
    const { client, disconnect } = fakeClient({ sessionId: 's3', sendAndWait: async () => ({ data: { content: 'x' } }) });
    const run = createSdkSessionRun(client, PROVIDER, usage, maxTokens, AGENT);
    await expect(run({ model: 'm', prompt: 'p', maxOutputTokens: 512 })).rejects.toThrow(/no usage recorded/i);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(maxTokens.has('s3')).toBe(false);
  });

  it('aborts then disconnects a session that hit its deadline, rethrowing the timeout and dropping partial usage', async () => {
    const usage = new Map<string, TokenUsage>([['s6', { inputTokens: 9, outputTokens: 9 }]]);
    const maxTokens = new Map<string, number>();
    const order: string[] = [];
    const { client, abort, disconnect } = fakeClient({
      sessionId: 's6',
      sendAndWait: async (_message, timeoutMs) => {
        order.push(`send:${timeoutMs}`);
        throw new Error(TIMEOUT);
      },
      abort: async () => {
        order.push('abort');
      },
    });
    disconnect.mockImplementation(async () => {
      order.push('disconnect');
    });
    const run = createSdkSessionRun(client, PROVIDER, usage, maxTokens, AGENT, 25);
    await expect(run({ model: 'm', prompt: 'p', maxOutputTokens: 512 })).rejects.toThrow(TIMEOUT);
    expect(order).toEqual(['send:25', 'abort', 'disconnect']);
    expect(abort).toHaveBeenCalledOnce();
    expect(usage.has('s6')).toBe(false);
    expect(maxTokens.has('s6')).toBe(false);
  });

  it('never aborts a session whose send succeeded', async () => {
    const usage = new Map<string, TokenUsage>([['s7', { inputTokens: 1, outputTokens: 1 }]]);
    const { client, abort } = fakeClient({ sessionId: 's7' });
    await createSdkSessionRun(client, PROVIDER, usage, new Map(), AGENT)({ model: 'm', prompt: 'p' });
    expect(abort).not.toHaveBeenCalled();
  });
});

describe('abortAfter', () => {
  it('hands back the cause when the abort succeeds', async () => {
    const cause = new Error(TIMEOUT);
    const { client } = fakeClient({ sessionId: 'a1' });
    const session = await client.createSession({});
    expect(await abortAfter(session, cause)).toBe(cause);
  });

  it('names both failures when the abort rejects too', async () => {
    const { client } = fakeClient({
      sessionId: 'a2',
      abort: async () => {
        throw new Error('runtime gone');
      },
    });
    const session = await client.createSession({});
    const err = await abortAfter(session, new Error(TIMEOUT));
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe(`${TIMEOUT}; abort also failed: runtime gone`);
  });
});
