/**
 * PAW In-Memory Store Adapter
 *
 * @fileoverview {@link StorePort} keep violation in memory. Back tests. Define reference
 * semantics sql.js and native adapter match: session-scoped row plus project-scoped
 * (null-session) row visible to all, escalated row visible to all on request,
 * resolve by file. Hold no persistence; process restart forget everything.
 *
 * @module @paw/adapters/store/memoryStore
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { StorePort, Violation } from '@paw/core';

/**
 * One stored row: violation plus scope and resolution state.
 *
 * @interface Row
 * @property {Violation} violation - The violation, with assigned id.
 * @property {string | null} sessionId - Owning session, null for project scope.
 * @property {boolean} escalated - Whether the session ended with it unresolved and the repo escalates.
 * @property {number | null} resolvedAt - Resolve time in milliseconds since epoch, null while unresolved.
 */
interface Row {
  violation: Violation;
  sessionId: string | null;
  escalated: boolean;
  resolvedAt: number | null;
}

/**
 * Create in-memory store.
 *
 * @param {() => number} [now] - Current time in milliseconds since epoch; default `Date.now`.
 * @returns {StorePort} Store backed by in-memory array.
 */
export function createMemoryStore(now: () => number = Date.now): StorePort {
  let rows: Row[] = [];
  let nextId = 1;

  return {
    async unresolvedFor(
      sessionId: string | null,
      withEscalated = false,
    ): Promise<Violation[]> {
      return rows
        .filter(
          (r) =>
            r.resolvedAt === null &&
            ((sessionId !== null && r.sessionId === sessionId) ||
              (r.escalated ? withEscalated : r.sessionId === null)),
        )
        .map((r) => r.violation);
    },

    async raise(
      violations: readonly Violation[],
      sessionId: string | null,
      escalated = false,
    ): Promise<void> {
      for (const v of violations) {
        rows.push({
          violation: { ...v, id: nextId },
          sessionId,
          escalated,
          resolvedAt: null,
        });
        nextId += 1;
      }
    },

    async resolveForFile(
      filePath: string,
      sessionId: string | null,
    ): Promise<number> {
      let resolved = 0;
      for (const r of rows) {
        const scopeMatches =
          r.sessionId === sessionId || (sessionId === null && r.escalated);
        if (r.resolvedAt === null && r.violation.filePath === filePath && scopeMatches) {
          r.resolvedAt = now();
          resolved += 1;
        }
      }
      return resolved;
    },

    async resolve(ids: readonly number[]): Promise<number> {
      const open = rows.filter((r) => r.resolvedAt === null && ids.includes(r.violation.id));
      for (const r of open) {
        r.resolvedAt = now();
      }
      return open.length;
    },

    async outstanding(): Promise<Violation[]> {
      return rows.filter((r) => r.resolvedAt === null).map((r) => r.violation);
    },

    async prune(filePath: string | null): Promise<number> {
      let cleared = 0;
      for (const r of rows) {
        if (r.resolvedAt === null && (filePath === null || r.violation.filePath === filePath)) {
          r.resolvedAt = now();
          cleared += 1;
        }
      }
      return cleared;
    },

    async escalate(sessionId: string): Promise<number> {
      const marked = rows.filter(
        (r) =>
          r.resolvedAt === null &&
          r.sessionId === sessionId &&
          !r.escalated &&
          !r.violation.indirectFix,
      );
      for (const r of marked) {
        r.escalated = true;
      }
      return marked.length;
    },

    async purgeResolved(days: number): Promise<number> {
      const cutoff = now() - days * 86_400_000;
      const kept = rows.filter((r) => r.resolvedAt === null || r.resolvedAt >= cutoff);
      const purged = rows.length - kept.length;
      rows = kept;
      return purged;
    },
  };
}
