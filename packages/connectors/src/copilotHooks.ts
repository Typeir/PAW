/**
 * PAW Copilot-Hooks Connector
 *
 * @fileoverview {@link HostConnector} adapting PAW to the Copilot hooks surface
 * by translation; core stay unaware of Copilot. Map hook payload to canonical
 * {@link PawEvent}, and canonical {@link PawResponse} back to the hook output
 * shape.
 *
 * A PascalCase key in `hooks.json` makes the Copilot harness send
 * `hook_event_name` and snake_case fields; a camelCase key sends camelCase
 * fields without an event name, and `paw hook` fills it in. `Stop` (`agentStop`)
 * ends a turn and is no PAW event. {@link SESSION_CLOSED} says which
 * `SessionEnd` is a session end.
 *
 * @module @paw/connectors/copilotHooks
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { HostConnector, PawEvent, PawEventType, PawResponse } from '@paw/core';
import {
  envMatch,
  extractCommands,
  extractPaths,
  sessionId,
  str,
  toolName,
} from './hookPayload.js';

/**
 * Host native name for each canonical event. {@link copilotHooksConnector.toEvent}
 * uses this map to translate a canonical type to its hook name.
 */
const COPILOT_EVENT_NAME: Record<PawEventType, string> = {
  'session.start': 'SessionStart',
  'prompt.submitted': 'UserPromptSubmit',
  'tool.pre': 'PreToolUse',
  'tool.post': 'PostToolUse',
  'session.end': 'SessionEnd',
};

/**
 * `SessionEnd` reason that means the session closed. The other reasons
 * (`complete`, `error`, `abort`, `timeout`) say how one agent run ended. The
 * runtime inside VS Code's Copilot Chat extension sends those after every turn
 * of a session that goes on.
 */
const SESSION_CLOSED = 'user_exit';

/**
 * Copilot agent tools that never write a file, under each name a hook payload
 * carries: Local harness names; Copilot harness Claude names under PascalCase
 * hook events (`Read`); Copilot harness runtime names under camelCase (`view`),
 * which a tool without a Claude name keeps under PascalCase too.
 */
const READ_ONLY_TOOLS: readonly string[] = [
  'read_file',
  'view_image',
  'grep_search',
  'file_search',
  'semantic_search',
  'list_dir',
  'get_errors',
  'get_terminal_output',
  'memory',
  'manage_todo_list',
  'vscode_askQuestions',
  'tool_search_tool_regex',
  'fetch_webpage',
  'task_complete',
  'Read',
  'Grep',
  'Glob',
  'WebFetch',
  'WebSearch',
  'AskUserQuestion',
  'TodoWrite',
  'view',
  'grep',
  'rg',
  'glob',
  'web_fetch',
  'web_search',
  'ask_user',
  'update_todo',
  'list_powershell',
  'read_powershell',
  'list_agents',
  'read_agent',
];

/**
 * Copilot-hooks connector.
 */
export const copilotHooksConnector: HostConnector = {
  name: 'copilot-hooks',
  readOnlyTools: READ_ONLY_TOOLS,

  eventName(type: PawEventType): string | null {
    return COPILOT_EVENT_NAME[type];
  },

  toEvent(raw: unknown): PawEvent | null {
    if (typeof raw !== 'object' || raw === null) {
      return null;
    }
    const r = raw as Record<string, unknown>;
    const event = str(r.hookEventName) ?? str(r.hook_event_name);
    const session = sessionId(r);
    switch (event) {
      case 'PreToolUse': {
        const paths = extractPaths(r);
        return {
          type: 'tool.pre',
          sessionId: session,
          toolName: toolName(r),
          targetPaths: paths,
          envMatch: envMatch(paths, extractCommands(r)),
        };
      }
      case 'PostToolUse':
        return {
          type: 'tool.post',
          sessionId: session,
          toolName: toolName(r),
          editedPaths: extractPaths(r),
          failed: r.toolFailed === true,
        };
      case 'UserPromptSubmit':
        return {
          type: 'prompt.submitted',
          sessionId: session,
          prompt: str(r.prompt) ?? '',
        };
      case 'SessionStart':
        return {
          type: 'session.start',
          sessionId: session,
          source: str(r.source) ?? 'unknown',
        };
      case 'SessionEnd':
        return r.reason === SESSION_CLOSED
          ? { type: 'session.end', sessionId: session, reason: SESSION_CLOSED }
          : null;
      default:
        return null;
    }
  },

  fromResponse(response: PawResponse, type: PawEventType): unknown {
    const hookEventName = COPILOT_EVENT_NAME[type];
    switch (response.kind) {
      case 'deny':
        return {
          continue: true,
          hookSpecificOutput: {
            hookEventName,
            permissionDecision: 'deny',
            permissionDecisionReason: response.reason,
          },
        };
      case 'allow':
        return response.additionalContext !== undefined
          ? {
              continue: true,
              hookSpecificOutput: {
                hookEventName,
                additionalContext: response.additionalContext,
              },
            }
          : { continue: true };
      case 'context':
        return { continue: true, systemMessage: response.additionalContext };
      case 'block':
        return { continue: true, decision: 'block', reason: response.reason };
      default:
        return { continue: true };
    }
  },
};
