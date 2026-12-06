/**
 * PAW Store Schema
 *
 * @fileoverview Tables hex store own, SQL both supported engines accept.
 * `Violation` carry five fields; table carry those five columns plus three store
 * need to scope and retire row. No `severity`, no `hook_event`, no
 * `memory_type_id` foreign key.
 *
 * @todo Not destination shape. Three piece future work:
 *
 * 1. **Migrations.** Apply idempotent DDL only; work while every column
 *    additive and no deployed database exist. Column type or meaning change
 *    need versioned migration path: `schema_version` row and ordered steps.
 * 2. **Modularisation into pseudo-ORM.** Table definitions, SQL that read
 *    them, row-to-domain mapping span this file and `sqlStore.ts`. Group
 *    them per aggregate; adding table become one module.
 * 3. **The nine columns return.** `severity`, `hook_event`, `memory_type_id` and
 *    the rest dropped; nothing in hex domain read them yet. They return
 *    with surfaces that need them, and `Violation` grow to match.
 *
 * @module @paw/adapters/store/sql/schema
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

/**
 * Column only the pre-5.0 `violations` table has. It is NOT NULL without a
 * default, so no row of this store fits that table.
 */
export const LEGACY_COLUMN = 'hook_event';

/**
 * Move the pre-5.0 `violations` table out of the way. Apply before
 * {@link STORE_SCHEMA_SQL}.
 */
export const RETIRE_LEGACY_SQL = `
DROP INDEX IF EXISTS idx_violations_open;
ALTER TABLE violations RENAME TO violations_pre5;
`;

/**
 * Copy the retired rows into the new table. Apply after {@link STORE_SCHEMA_SQL}.
 */
export const COPY_LEGACY_SQL = `
INSERT INTO violations (id, file_path, rule, message, indirect_fix, session_id, resolved_at)
  SELECT id, file_path, rule, message, indirect_fix, session_id, resolved_at FROM violations_pre5;
`;

/**
 * Column the first 5.0 `violations` table lacks.
 */
export const ESCALATED_COLUMN = 'escalated';

/**
 * Add {@link ESCALATED_COLUMN} to an existing table; no row starts escalated.
 */
export const ADD_ESCALATED_SQL = `
ALTER TABLE violations ADD COLUMN ${ESCALATED_COLUMN} INTEGER NOT NULL DEFAULT 0;
`;

/**
 * Idempotent DDL for store. Applied on every open; fresh database and
 * existing one converge to same shape.
 */
export const STORE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS violations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_path TEXT NOT NULL,
  rule TEXT NOT NULL,
  message TEXT NOT NULL,
  indirect_fix INTEGER NOT NULL DEFAULT 0,
  session_id TEXT,
  resolved_at TEXT,
  escalated INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_violations_open
  ON violations(file_path, session_id) WHERE resolved_at IS NULL;
CREATE TABLE IF NOT EXISTS paw_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;
