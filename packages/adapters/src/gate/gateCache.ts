/**
 * PAW gate cache (warm)
 *
 * @fileoverview Cache held by the resident daemon (doc 10 §8b). Import each
 * gate once at daemon start and keep it. Invalidate by `mtimeMs` and `size`;
 * size also detects edits within the same millisecond. Re-import changed gates
 * with a `?v=<mtime>` cache-buster to bypass ESM memoisation. Remove gates that
 * no longer exist, and clear the cache when the gates directory is gone.
 *
 * @module @paw/adapters/gate/gateCache
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_BLOCK_ON,
  type DetachedGates,
  type GateRunner,
  type GateSeverity,
  type HealthReport,
  type QualityGate,
  type RelatedFiles,
} from '@paw/core';
import { nodeBlockOn } from './blockOn.js';
import { GATE_FILE, executeGates } from './gateExec.js';
import { HOOK_TOOL_MS, PATIENT_TOOL_MS, gateOf } from './gateModule.js';
import { gateRelatedFiles } from './relatedFiles.js';

/**
 * Cached gate with file stats that validate it.
 *
 * @interface CachedGate
 * @property {number} mtimeMs - Last-modified time when imported.
 * @property {number} size - File size when imported.
 * @property {QualityGate} gate - Loaded gate.
 */
interface CachedGate {
  mtimeMs: number;
  size: number;
  gate: QualityGate;
}

/**
 * Return current gates. Import only new or changed since last time. Drop any
 * that vanished.
 *
 * @param {string} gatesDir - Absolute `.paw/gates` path.
 * @param {Map<string, CachedGate>} cache - Per-file cache to maintain.
 * @returns {Promise<QualityGate[]>} Current gates.
 */
async function loadCached(
  gatesDir: string,
  cache: Map<string, CachedGate>,
): Promise<QualityGate[]> {
  if (!existsSync(gatesDir)) {
    cache.clear();
    return [];
  }
  const files = readdirSync(gatesDir).filter((f) => GATE_FILE.test(f));
  const present = new Set(files);
  for (const key of [...cache.keys()]) {
    if (!present.has(key)) {
      cache.delete(key);
    }
  }
  const gates: QualityGate[] = [];
  for (const file of files) {
    const full = path.join(gatesDir, file);
    const stat = statSync(full);
    const hit = cache.get(file);
    if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) {
      gates.push(hit.gate);
      continue;
    }
    const url = `${pathToFileURL(full).href}?v=${stat.mtimeMs}`;
    const gate = gateOf(
      await import(url),
      ({ tool, detached }) => tool.timeoutMs ?? (detached ? PATIENT_TOOL_MS : HOOK_TOOL_MS),
    );
    if (gate !== null) {
      cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, gate });
      gates.push(gate);
    } else {
      cache.delete(file);
    }
  }
  return gates;
}

/**
 * Create warm {@link GateRunner} bound to project root. Cache live for runner
 * lifetime — the daemon's. `runForFiles` leaves the detached gates to
 * `runDetached`. `blockOn` is read per run; when it does not read, the
 * run uses {@link DEFAULT_BLOCK_ON}. `relatedFiles` asks every gate, detached
 * ones included.
 *
 * @param {string} rootDir - Absolute project root; gates live under `.paw/gates`.
 * @param {(reason: string) => void} report - Receive why the default threshold is in force, and why a gate named no related file.
 * @returns {GateRunner & DetachedGates & RelatedFiles} Runner import gates once, invalidate by stat.
 */
export function createGateCache(
  rootDir: string,
  report: (reason: string) => void,
): GateRunner & DetachedGates & RelatedFiles {
  const cache = new Map<string, CachedGate>();
  const gatesDir = path.join(rootDir, '.paw', 'gates');
  const blockOn = async (): Promise<GateSeverity> => {
    try {
      return await nodeBlockOn(rootDir);
    } catch (err: unknown) {
      report(`gates block on ${DEFAULT_BLOCK_ON}: ${String(err)}`);
      return DEFAULT_BLOCK_ON;
    }
  };
  const select = async (detached: boolean): Promise<QualityGate[]> =>
    (await loadCached(gatesDir, cache)).filter((gate) => (gate.detached ?? false) === detached);
  return {
    async runForFiles(relativePaths: readonly string[]): Promise<HealthReport> {
      return executeGates(rootDir, relativePaths, await select(false), await blockOn());
    },
    async detachedIds(): Promise<readonly string[]> {
      return (await select(true)).map((gate) => gate.id);
    },
    async runDetached(relativePaths: readonly string[]): Promise<HealthReport> {
      return executeGates(rootDir, relativePaths, await select(true), await blockOn());
    },
    async relatedFiles(relativePaths: readonly string[]): Promise<readonly string[]> {
      return gateRelatedFiles(rootDir, await loadCached(gatesDir, cache), relativePaths, report);
    },
  };
}
