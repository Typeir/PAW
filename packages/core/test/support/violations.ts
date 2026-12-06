/**
 * PAW Violation Test Support
 *
 * @fileoverview Scoped in-memory store and gate report builder for use-case
 * tests that follow a violation across sessions.
 *
 * @module @paw/core/test/support/violations
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { GateFinding, HealthReport, StorePort, Violation } from '../../src/index.js';

/**
 * Report of one critical gate.
 *
 * @param {GateFinding[]} findings - What the gate found; none means it passed.
 * @returns {HealthReport} The report.
 */
export function report(findings: GateFinding[]): HealthReport {
  const failed = findings.length > 0 ? 1 : 0;
  return {
    timestamp: 't',
    mode: 'changed-only',
    changedFiles: null,
    blockOn: 'critical',
    overall: failed === 1 ? 'FAIL' : 'PASS',
    summary: {
      totalGates: 1,
      passed: 1 - failed,
      failed,
      totalFindings: findings.length,
      hasCritical: failed === 1,
    },
    gates: [
      {
        gate: 'g',
        passed: failed === 0,
        severity: 'critical',
        findings,
        stats: { filesChecked: 1, findingsCount: findings.length, durationMs: 0 },
      },
    ],
  };
}

/**
 * Store that scopes rows by session, as the adapters do.
 *
 * @returns {StorePort & { scopeOf: (filePath: string) => (string | null)[]; escalatedFrom: () => (string | null)[] }} The store, the scopes holding a file, and the sessions of escalated rows.
 */
export function scopedStore(): StorePort & {
  scopeOf: (filePath: string) => (string | null)[];
  escalatedFrom: () => (string | null)[];
} {
  let rows: { violation: Violation; sessionId: string | null; escalated: boolean }[] = [];
  const drop = (gone: (row: (typeof rows)[number]) => boolean): number => {
    const before = rows.length;
    rows = rows.filter((row) => !gone(row));
    return before - rows.length;
  };
  return {
    scopeOf: (filePath) =>
      rows.filter((row) => row.violation.filePath === filePath).map((row) => row.sessionId),
    escalatedFrom: () => rows.filter((row) => row.escalated).map((row) => row.sessionId),
    unresolvedFor: async (sessionId, withEscalated = false) =>
      rows
        .filter(
          (row) =>
            (sessionId !== null && row.sessionId === sessionId) ||
            (row.escalated ? withEscalated : row.sessionId === null),
        )
        .map((row) => row.violation),
    raise: async (violations, sessionId, escalated = false) => {
      rows.push(...violations.map((violation) => ({ violation, sessionId, escalated })));
    },
    resolveForFile: async (filePath, sessionId) =>
      drop(
        (row) =>
          row.violation.filePath === filePath &&
          (row.sessionId === sessionId || (sessionId === null && row.escalated)),
      ),
    resolve: async (ids) => drop((row) => ids.includes(row.violation.id)),
    outstanding: async () => rows.map((row) => row.violation),
    prune: async (filePath) =>
      drop((row) => filePath === null || row.violation.filePath === filePath),
    escalate: async (sessionId) => {
      const moved = rows.filter(
        (row) => row.sessionId === sessionId && !row.violation.indirectFix,
      );
      moved.forEach((row) => {
        row.escalated = true;
      });
      return moved.length;
    },
    purgeResolved: async () => 0,
  };
}
