/**
 * PAW SQL Store Adapter
 *
 * @fileoverview {@link StorePort} and {@link ConfigPort} over any
 * {@link SqlDriver}, build on Kysely. SQL come from schema Kysely
 * check; both engines share one implementation. Same semantics as
 * {@link createMemoryStore}: session see own
 * rows plus project-scoped ones, escalated ones on request, resolution match scope exactly —
 * clear file in one session must not retire other session's row for it.
 *
 * Session scope use `where('session_id', 'is', null)` for project rows and
 * `= sessionId` for own; NULL-safe.
 *
 * @module @paw/adapters/store/sql/sqlStore
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { ConfigPort, StorePort, Violation } from '@paw/core';
import { sql } from 'kysely';
import type { SqlDriver } from './driver.js';
import { createKysely, type Database } from './kyselyDialect.js';
import {
  ADD_ESCALATED_SQL,
  COPY_LEGACY_SQL,
  ESCALATED_COLUMN,
  LEGACY_COLUMN,
  RETIRE_LEGACY_SQL,
  STORE_SCHEMA_SQL,
} from './schema.js';

/** Selected violation row, before map back to domain shape. */
type ViolationRow = Pick<
  Database['violations'],
  'file_path' | 'rule' | 'message' | 'indirect_fix'
> & { id: number };

/** Columns violation query read. */
const VIOLATION_COLUMNS = ['id', 'file_path', 'rule', 'message', 'indirect_fix'] as const;

/**
 * Rebuild {@link Violation} from stored row, put `indirectFix` back to
 * boolean from integer SQLite store it as.
 *
 * @param {ViolationRow} row - Stored row.
 * @returns {Violation} Domain violation.
 */
function toViolation(row: ViolationRow): Violation {
  return {
    id: Number(row.id),
    filePath: row.file_path,
    rule: row.rule,
    message: row.message,
    indirectFix: row.indirect_fix !== 0,
  };
}

/**
 * Bring a database to the current schema. A pre-5.0 `violations` table is kept
 * as `violations_pre5` and its rows are copied. A 5.0 table without
 * {@link ESCALATED_COLUMN} gets the column.
 *
 * @param {SqlDriver} driver - Engine binding to execute against.
 */
function applySchema(driver: SqlDriver): void {
  const columns = driver.all('PRAGMA table_info(violations)').map((column) => column.name);
  if (!columns.includes(LEGACY_COLUMN)) {
    driver.exec(STORE_SCHEMA_SQL);
    if (columns.length > 0 && !columns.includes(ESCALATED_COLUMN)) {
      driver.exec(ADD_ESCALATED_SQL);
    }
    return;
  }
  driver.exec('BEGIN');
  driver.exec(RETIRE_LEGACY_SQL);
  driver.exec(STORE_SCHEMA_SQL);
  driver.exec(COPY_LEGACY_SQL);
  driver.exec('COMMIT');
}

/**
 * Create store backed by SQL engine. Schema apply on creation; fresh
 * database and existing one both ready to use on return.
 *
 * @param {SqlDriver} driver - Engine binding to execute against.
 * @returns {StorePort & ConfigPort} Store.
 */
export function createSqlStore(driver: SqlDriver): StorePort & ConfigPort {
  applySchema(driver);
  const db = createKysely(driver);
  const now = sql<string>`datetime('now')`;

  return {
    async unresolvedFor(
      sessionId: string | null,
      withEscalated = false,
    ): Promise<Violation[]> {
      const rows = await db
        .selectFrom('violations')
        .select(VIOLATION_COLUMNS)
        .where('resolved_at', 'is', null)
        .where((eb) =>
          eb.or([
            eb.and([eb('session_id', 'is', null), eb('escalated', '=', 0)]),
            ...(sessionId === null ? [] : [eb('session_id', '=', sessionId)]),
            ...(withEscalated ? [eb('escalated', '=', 1)] : []),
          ]),
        )
        .orderBy('id')
        .execute();
      return rows.map(toViolation);
    },

    async raise(
      violations: readonly Violation[],
      sessionId: string | null,
      escalated = false,
    ): Promise<void> {
      for (const violation of violations) {
        await db
          .insertInto('violations')
          .values({
            file_path: violation.filePath,
            rule: violation.rule,
            message: violation.message,
            indirect_fix: violation.indirectFix ? 1 : 0,
            session_id: sessionId,
            escalated: escalated ? 1 : 0,
          })
          .execute();
      }
    },

    async resolveForFile(
      filePath: string,
      sessionId: string | null,
    ): Promise<number> {
      const base = db
        .updateTable('violations')
        .set({ resolved_at: now })
        .where('resolved_at', 'is', null)
        .where('file_path', '=', filePath);
      const scoped =
        sessionId === null
          ? base.where((eb) => eb.or([eb('session_id', 'is', null), eb('escalated', '=', 1)]))
          : base.where('session_id', '=', sessionId);
      return Number((await scoped.executeTakeFirst()).numUpdatedRows);
    },

    async resolve(ids: readonly number[]): Promise<number> {
      const resolved = await db
        .updateTable('violations')
        .set({ resolved_at: now })
        .where('resolved_at', 'is', null)
        .where('id', 'in', [...ids])
        .executeTakeFirst();
      return Number(resolved.numUpdatedRows);
    },

    async outstanding(): Promise<Violation[]> {
      const rows = await db
        .selectFrom('violations')
        .select(VIOLATION_COLUMNS)
        .where('resolved_at', 'is', null)
        .orderBy('id')
        .execute();
      return rows.map(toViolation);
    },

    async prune(filePath: string | null): Promise<number> {
      const base = db
        .updateTable('violations')
        .set({ resolved_at: now })
        .where('resolved_at', 'is', null);
      const scoped = filePath === null ? base : base.where('file_path', '=', filePath);
      return Number((await scoped.executeTakeFirst()).numUpdatedRows);
    },

    async escalate(sessionId: string): Promise<number> {
      const marked = await db
        .updateTable('violations')
        .set({ escalated: 1 })
        .where('resolved_at', 'is', null)
        .where('session_id', '=', sessionId)
        .where('escalated', '=', 0)
        .where('indirect_fix', '=', 0)
        .executeTakeFirst();
      return Number(marked.numUpdatedRows);
    },

    async purgeResolved(days: number): Promise<number> {
      const purged = await db
        .deleteFrom('violations')
        .where('resolved_at', '<', sql<string>`datetime('now', ${`-${days} days`})`)
        .executeTakeFirst();
      return Number(purged.numDeletedRows);
    },

    async getConfig(key: string): Promise<string | null> {
      const row = await db
        .selectFrom('paw_config')
        .select('value')
        .where('key', '=', key)
        .executeTakeFirst();
      return row === undefined ? null : row.value;
    },

    async setConfig(key: string, value: string): Promise<void> {
      await db
        .insertInto('paw_config')
        .values({ key, value })
        .onConflict((oc) => oc.column('key').doUpdateSet({ value, updated_at: now }))
        .execute();
    },
  };
}
