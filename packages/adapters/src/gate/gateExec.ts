/**
 * PAW Gate Execution
 *
 * @fileoverview Gate-run shared by cold {@link module:@paw/adapters/gate/nodeGateRunner}
 * and warm {@link module:@paw/adapters/gate/gateCache}. Build single-file
 * {@link GateContext}, run each gate (catch throw as critical
 * `gate-error`), assemble {@link HealthReport}. `.pawignore`d files reach no
 * gate but the secrets gate, which gets every file git does not ignore;
 * findings the repo ignores are dropped by {@link applyIgnores}. Gate-module loading —
 * import-per-call vs cache with mtime-invalidation — stay with each loader.
 * Downstream steps live here.
 *
 * @module @paw/adapters/gate/gateExec
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { execSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type {
  GateContext,
  GateResult,
  GateSeverity,
  HealthReport,
  QualityGate,
} from '@paw/core';

import { applyIgnores, GATE_ERROR_RULE, judgeFindings, SECRETS_GATE_ID } from '@paw/core';
import { gitIgnored } from '../file/nodeGitIgnored.js';
import { createNodePawIgnore } from '../file/nodePawIgnore.js';

export { GATE_FILE } from '@paw/core';

/**
 * Build single-file context gate get, scoped to edited paths.
 *
 * @param {string} rootDir - Absolute project root.
 * @param {readonly string[]} relativePaths - Edited paths relative to root.
 * @returns {GateContext} Context, changed-only mode over those paths.
 */
function singleFileContext(
  rootDir: string,
  relativePaths: readonly string[],
): GateContext {
  const changed = new Set(relativePaths.map((f) => f.replace(/\\/g, '/')));
  const cache = new Map<string, string>();
  return {
    rootDir,
    mode: 'changed-only',
    changedFiles: changed,
    staged: false,
    async targetFiles(appliesTo: string[]): Promise<string[]> {
      const matched = [...changed].filter((f) =>
        appliesTo.some((ext) => f.endsWith(ext)),
      );
      const existing: string[] = [];
      for (const f of matched) {
        try {
          await fs.access(path.join(rootDir, f));
          existing.push(f);
        } catch {
          /* deleted since edit — nothing left to check, not gate error */
        }
      }
      return existing;
    },
    async readFile(relativePath: string): Promise<string> {
      const norm = relativePath.replace(/\\/g, '/');
      const hit = cache.get(norm);
      if (hit !== undefined) {
        return hit;
      }
      const content = await fs.readFile(path.join(rootDir, relativePath), 'utf-8');
      cache.set(norm, content);
      return content;
    },
    git(command: string): string {
      return execSync(`git ${command}`, {
        cwd: rootDir,
        encoding: 'utf-8',
        timeout: 10000,
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();
    },
  };
}

/**
 * Which of the given paths a gate may not see.
 *
 * @callback IgnoredPaths
 * @param {readonly string[]} paths - Repo-relative paths.
 * @returns {ReadonlySet<string>} The ignored ones.
 */
type IgnoredPaths = (paths: readonly string[]) => ReadonlySet<string>;

/**
 * Paths one kind of gate runs on.
 *
 * @interface GateScope
 * @property {IgnoredPaths} ignored - Ignore rule of the scope.
 * @property {readonly string[]} paths - Given paths the rule leaves.
 * @property {GateContext} context - Context over those paths.
 */
interface GateScope {
  readonly ignored: IgnoredPaths;
  readonly paths: readonly string[];
  readonly context: GateContext;
}

/**
 * Build the scope an ignore rule leaves.
 *
 * @param {string} rootDir - Absolute project root.
 * @param {readonly string[]} relativePaths - Given paths, `/`-separated.
 * @param {IgnoredPaths} ignored - Ignore rule.
 * @returns {GateScope} Scope.
 */
function scopeOf(
  rootDir: string,
  relativePaths: readonly string[],
  ignored: IgnoredPaths,
): GateScope {
  const skipped = ignored(relativePaths);
  const paths = relativePaths.filter((file) => !skipped.has(file));
  return { ignored, paths, context: singleFileContext(rootDir, paths) };
}

/**
 * Run one gate. Derive `passed` from the findings left after ignores; contain
 * any throw as critical `gate-error`, which no directive suppresses. A gate with
 * no path left to see does not run and passes.
 *
 * @param {QualityGate} gate - Gate to run.
 * @param {GateScope} scope - Paths the gate runs on.
 * @returns {Promise<GateResult>} Gate's result.
 */
async function runGate(
  gate: QualityGate,
  { ignored, paths, context }: GateScope,
): Promise<GateResult> {
  if (paths.length === 0) {
    return {
      gate: gate.id,
      passed: true,
      severity: 'info',
      findings: [],
      stats: { filesChecked: 0, findingsCount: 0, durationMs: 0 },
    };
  }
  const start = performance.now();
  try {
    const result = await gate.check(context);
    const reported = result.findings ?? [];
    const skipped = ignored([...new Set(reported.map((finding) => finding.file))]);
    const findings = await applyIgnores(gate.id, reported, {
      isIgnored: (file) => skipped.has(file),
      readFile: (file) => context.readFile(file),
    });
    return {
      gate: gate.id,
      passed: findings.length === 0,
      severity: result.severity,
      findings,
      stats: {
        filesChecked: result.stats?.filesChecked ?? 0,
        findingsCount: findings.length,
        durationMs: Math.round(performance.now() - start),
      },
    };
  } catch (err: unknown) {
    return {
      gate: gate.id,
      passed: false,
      severity: 'critical',
      findings: [
        {
          file: gate.id,
          rule: GATE_ERROR_RULE,
          message: (err instanceof Error ? err.message : String(err)).slice(0, 300),
          suggestion: 'Check gate implementation',
        },
      ],
      stats: {
        filesChecked: 0,
        findingsCount: 1,
        durationMs: Math.round(performance.now() - start),
      },
    };
  }
}

/**
 * Assemble report from per-gate results.
 *
 * @param {GateResult[]} results - Gate results.
 * @param {readonly string[]} relativePaths - Gated paths.
 * @param {GateSeverity} blockOn - Lowest severity that blocks.
 * @returns {HealthReport} Aggregate report.
 */
function assemble(
  results: GateResult[],
  relativePaths: readonly string[],
  blockOn: GateSeverity,
): HealthReport {
  const reaches = (level: GateSeverity): boolean =>
    judgeFindings(results, level).some(({ blocks }) => blocks);
  return {
    timestamp: new Date().toISOString(),
    mode: 'changed-only',
    changedFiles: relativePaths.map((f) => f.replace(/\\/g, '/')),
    blockOn,
    overall: reaches(blockOn) ? 'FAIL' : 'PASS',
    summary: {
      totalGates: results.length,
      passed: results.filter((r) => r.passed).length,
      failed: results.filter((r) => !r.passed).length,
      totalFindings: results.reduce((n, r) => n + r.findings.length, 0),
      hasCritical: reaches('critical'),
    },
    gates: results,
  };
}

/**
 * Run already-loaded gates against edited files, assemble report.
 * Shared by both loaders. The report names the files at least one gate could see.
 *
 * @param {string} rootDir - Absolute project root.
 * @param {readonly string[]} relativePaths - Edited paths relative to root.
 * @param {readonly QualityGate[]} gates - Gates to run.
 * @param {GateSeverity} blockOn - Lowest severity that blocks.
 * @returns {Promise<HealthReport>} Report.
 */
export async function executeGates(
  rootDir: string,
  relativePaths: readonly string[],
  gates: readonly QualityGate[],
  blockOn: GateSeverity,
): Promise<HealthReport> {
  const given = relativePaths.map((file) => file.replace(/\\/g, '/'));
  const isPawIgnored = createNodePawIgnore(rootDir);
  const general = scopeOf(
    rootDir,
    given,
    (paths) => new Set(paths.filter((file) => isPawIgnored(file))),
  );
  const seen = new Set(general.paths);
  const results: GateResult[] = [];
  for (const gate of gates) {
    const scope =
      gate.id === SECRETS_GATE_ID
        ? scopeOf(rootDir, given, (paths) => gitIgnored(rootDir, paths))
        : general;
    scope.paths.forEach((file) => seen.add(file));
    results.push(await runGate(gate, scope));
  }
  return assemble(results, given.filter((file) => seen.has(file)), blockOn);
}
