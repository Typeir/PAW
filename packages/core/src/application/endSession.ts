/**
 * PAW Session End
 *
 * @fileoverview `session.end` use-case. Escalates the session's unresolved
 * blocking violations when the repo asks for it, then deletes old resolved rows.
 *
 * @module @paw/core/application/endSession
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { PawResponse, SessionEndEvent } from '../domain/event.js';
import type { StorePort } from '../ports/index.js';

/**
 * Days a resolved violation is kept.
 */
export const RESOLVED_RETENTION_DAYS = 30;

/**
 * What the use-case needs.
 *
 * @interface EndSessionDeps
 * @property {StorePort} store - Violation store.
 * @property {() => Promise<boolean>} escalates - Whether the repo escalates violations; read per call.
 */
export interface EndSessionDeps {
  readonly store: StorePort;
  readonly escalates: () => Promise<boolean>;
}

/**
 * Handle the end of a session. An end without a session id escalates nothing.
 *
 * @param {EndSessionDeps} deps - Store and escalation switch.
 * @param {SessionEndEvent} event - The end event.
 * @returns {Promise<PawResponse>} Always `noop`.
 */
export async function endSession(
  deps: EndSessionDeps,
  event: SessionEndEvent,
): Promise<PawResponse> {
  if (event.sessionId !== null && (await deps.escalates())) {
    await deps.store.escalate(event.sessionId);
  }
  await deps.store.purgeResolved(RESOLVED_RETENTION_DAYS);
  return { kind: 'noop' };
}
