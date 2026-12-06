/**
 * PAW Copilot-Hooks Connector Tests
 *
 * @fileoverview Test translation both way. Every event mapping, path
 * extract from object and JSON-string args, malformed args, env detect,
 * both id casing, unknown-event and non-object null case, every response
 * kind. Cover `copilotHooks.ts` to 100%.
 *
 * @module @paw/connectors/test/copilotHooks
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { copilotHooksConnector as c } from '../src/copilotHooks.js';

describe('copilotHooksConnector.readOnlyTools', () => {
  it('declares the host tools that only read', () => {
    expect(c.readOnlyTools).toEqual(expect.arrayContaining(['read_file', 'grep_search', 'list_dir']));
  });

  it('declares web fetch under the Local name and both Copilot harness names', () => {
    expect(c.readOnlyTools).toEqual(expect.arrayContaining(['fetch_webpage', 'WebFetch', 'web_fetch']));
  });

  it('declares the Copilot harness read tools under PascalCase hook events', () => {
    expect(c.readOnlyTools).toEqual(
      expect.arrayContaining(['Read', 'Grep', 'Glob', 'WebSearch', 'AskUserQuestion', 'TodoWrite']),
    );
  });

  it('declares the Copilot harness read tools under camelCase hook events', () => {
    expect(c.readOnlyTools).toEqual(
      expect.arrayContaining([
        'view',
        'grep',
        'rg',
        'glob',
        'web_search',
        'ask_user',
        'update_todo',
        'list_powershell',
        'read_powershell',
        'list_agents',
        'read_agent',
      ]),
    );
  });

  it('declares no tool that writes or runs a shell', () => {
    for (const tool of [
      'replace_string_in_file',
      'run_in_terminal',
      'Write',
      'Edit',
      'Bash',
      'create',
      'edit',
      'powershell',
      'bash',
      'stop_powershell',
      'write_agent',
      'task',
    ]) {
      expect(c.readOnlyTools).not.toContain(tool);
    }
  });
});

describe('copilotHooksConnector.eventName', () => {
  it('maps each canonical event to its Copilot name', () => {
    expect(c.eventName('tool.pre')).toBe('PreToolUse');
    expect(c.eventName('tool.post')).toBe('PostToolUse');
    expect(c.eventName('prompt.submitted')).toBe('UserPromptSubmit');
    expect(c.eventName('session.start')).toBe('SessionStart');
    expect(c.eventName('session.end')).toBe('SessionEnd');
  });
});

describe('copilotHooksConnector.toEvent', () => {
  it('returns null for a non-object payload', () => {
    expect(c.toEvent('nope')).toBeNull();
  });

  it('returns null for an unrecognised hook event', () => {
    expect(c.toEvent({ hookEventName: 'PreCompact' })).toBeNull();
  });

  it('maps PreToolUse with object args and detects an env file', () => {
    const e = c.toEvent({
      hookEventName: 'PreToolUse',
      session_id: 's1',
      tool_name: 'edit',
      toolInput: { path: 'src\\a.ts' },
    });
    expect(e).toMatchObject({
      type: 'tool.pre',
      sessionId: 's1',
      toolName: 'edit',
      targetPaths: ['src/a.ts'],
      envMatch: null,
    });

    const env = c.toEvent({
      hookEventName: 'PreToolUse',
      toolArgs: JSON.stringify({ filePath: '.env.local' }),
    });
    expect(env).toMatchObject({ envMatch: '.env.local' });
  });

  it('detects an env file a shell command reaches for', () => {
    expect(
      c.toEvent({
        hookEventName: 'PreToolUse',
        tool_name: 'bash',
        tool_input: { command: 'cat .env.local' },
      }),
    ).toMatchObject({ type: 'tool.pre', targetPaths: [], envMatch: '.env.local' });
  });

  it('tolerates malformed JSON args as no paths', () => {
    const e = c.toEvent({ hookEventName: 'PreToolUse', toolArgs: 'not json', sessionId: 's2' });
    expect(e).toMatchObject({ type: 'tool.pre', sessionId: 's2', targetPaths: [] });
  });

  it('maps PostToolUse with a failure flag', () => {
    const e = c.toEvent({
      hookEventName: 'PostToolUse',
      tool_input: { file_path: 'src/b.ts' },
      toolFailed: true,
    });
    expect(e).toMatchObject({ type: 'tool.post', editedPaths: ['src/b.ts'], failed: true });
  });

  it('maps UserPromptSubmit, defaulting an absent prompt to empty', () => {
    expect(c.toEvent({ hookEventName: 'UserPromptSubmit', prompt: 'hi' })).toMatchObject({
      type: 'prompt.submitted',
      prompt: 'hi',
    });
    expect(c.toEvent({ hookEventName: 'UserPromptSubmit' })).toMatchObject({
      type: 'prompt.submitted',
      prompt: '',
    });
  });

  it('reads a camelCase tool name', () => {
    expect(
      c.toEvent({ hookEventName: 'PreToolUse', toolName: 'grep' }),
    ).toMatchObject({ type: 'tool.pre', toolName: 'grep' });
  });

  it('maps SessionStart, keeping a given source and defaulting an absent one', () => {
    expect(c.toEvent({ hookEventName: 'SessionStart', source: 'resume' })).toMatchObject({
      type: 'session.start',
      source: 'resume',
    });
    expect(c.toEvent({ hookEventName: 'SessionStart' })).toMatchObject({
      type: 'session.start',
      source: 'unknown',
    });
  });

  it('maps a SessionEnd that closed the session, from either payload format', () => {
    const closed = { type: 'session.end', sessionId: 'S', reason: 'user_exit' };
    expect(
      c.toEvent({ hook_event_name: 'SessionEnd', session_id: 'S', reason: 'user_exit' }),
    ).toEqual(closed);
    expect(c.toEvent({ hookEventName: 'SessionEnd', sessionId: 'S', reason: 'user_exit' })).toEqual(
      closed,
    );
  });

  it.each(['complete', 'error', 'abort', 'timeout', undefined])(
    'takes SessionEnd with reason %s for the end of a run, not of the session',
    (reason) => {
      expect(c.toEvent({ hook_event_name: 'SessionEnd', session_id: 'S', reason })).toBeNull();
    },
  );

  it('never takes a turn end for a session end, even when its hook runs session.end', () => {
    expect(c.toEvent({ hook_event_name: 'Stop', stop_reason: 'end_turn' })).toBeNull();
    expect(
      c.toEvent({ hookEventName: 'SessionEnd', hook_event_name: 'Stop', stop_reason: 'end_turn' }),
    ).toBeNull();
    expect(c.toEvent({ hookEventName: 'SessionEnd', stopReason: 'end_turn' })).toBeNull();
  });
});

describe('copilotHooksConnector.fromResponse', () => {
  it('renders a deny as a permission denial tagged with the firing event', () => {
    expect(c.fromResponse({ kind: 'deny', reason: 'blocked' }, 'tool.pre')).toEqual({
      continue: true,
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'blocked',
      },
    });
  });

  it('renders a bare allow as continue', () => {
    expect(c.fromResponse({ kind: 'allow' }, 'tool.pre')).toEqual({ continue: true });
  });

  it('tags additionalContext with the firing event, not always PreToolUse', () => {
    expect(c.fromResponse({ kind: 'allow', additionalContext: 'note' }, 'tool.post')).toEqual({
      continue: true,
      hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: 'note' },
    });
  });

  it('renders context as a system message', () => {
    expect(c.fromResponse({ kind: 'context', additionalContext: 'L1' }, 'prompt.submitted')).toEqual(
      { continue: true, systemMessage: 'L1' },
    );
  });

  it('renders a block with a decision and reason', () => {
    expect(c.fromResponse({ kind: 'block', reason: 'gate' }, 'tool.post')).toEqual({
      continue: true,
      decision: 'block',
      reason: 'gate',
    });
  });

  it('renders a noop as continue', () => {
    expect(c.fromResponse({ kind: 'noop' }, 'session.end')).toEqual({ continue: true });
  });
});
