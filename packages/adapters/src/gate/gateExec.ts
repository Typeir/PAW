/**
 * PAW Gate Execution
 *
 * @fileoverview Gate-run shared by cold {@link module:@paw/adapters/gate/nodeGateRunner}
 * and warm {@link module:@paw/adapters/gate/gateCache}. Build single-file
 * {@link GateContext}, run each gate (catch throw as critical
 * `gate-error`), assemble {@link HealthReport}. `.pawignore`d files reach only
 * the secrets gate and gates that declare `everyFile`, which get every file git
 * does not ignore;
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

import {
  applyIgnores,
  GATE_ERROR_RULE,
  judgeFindings,
  SECRETS_GATE_ID,
  withApproval,
} from '@paw/core';
import { gitIgnored } from '../file/nodeGitIgnored.js';
import { createNodePawIgnore } from '../file/nodePawIgnore.js';

export { GATE_FILE } from '@paw/core';

/**
 * What a run over the index knows beyond the changed paths.
 *
 * @interface CommitRun
 * @property {readonly string[]} deleted - Paths the index deletes, `/`-separated.
 * @property {ReadonlySet<string>} approved - Ids of the gates the operator approved for the staged content.
 */
export interface CommitRun {
  readonly deleted: readonly string[];
  readonly approved: ReadonlySet<string>;
}

/**
 * Build single-file context gate get, scoped to edited paths.
 *
 * @param {string} rootDir - Absolute project root.
 * @param {readonly string[]} relativePaths - Edited paths relative to root.
 * @param {ReadonlySet<string>} [deleted] - Paths the index deletes; given when the run covers the index.
 * @returns {GateContext} Context, changed-only mode over those paths.
 */
function singleFileContext(
  rootDir: string,
  relativePaths: readonly string[],
  deleted?: ReadonlySet<string>,
): GateContext {
  const changed = new Set(relativePaths.map((f) => f.replace(/\\/g, '/')));
  const cache = new Map<string, string>();
  return {
    rootDir,
    mode: 'changed-only',
    changedFiles: changed,
    staged: deleted !== undefined,
    async targetFiles(appliesTo: string[]): Promise<string[]> {
      const matched = [...changed].filter(
        (f) => !deleted?.has(f) && appliesTo.some((ext) => f.endsWith(ext)),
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
 * @param {ReadonlySet<string>} [deleted] - Paths the index deletes; given when the run covers the index.
 * @returns {GateScope} Scope.
 */
function scopeOf(
  rootDir: string,
  relativePaths: readonly string[],
  ignored: IgnoredPaths,
  deleted?: ReadonlySet<string>,
): GateScope {
  const skipped = ignored(relativePaths);
  const paths = relativePaths.filter((file) => !skipped.has(file));
  return { ignored, paths, context: singleFileContext(rootDir, paths, deleted) };
}

/**
 * Whether a gate gets every file git does not ignore.
 *
 * @param {QualityGate} gate - Gate to test.
 * @returns {boolean} True for the secrets gate and for one that declares `everyFile`.
 */
function seesEveryFile(gate: QualityGate): boolean {
  return gate.everyFile === true || gate.id === SECRETS_GATE_ID;
}

/**
 * Whether a gate has something to check: a path with an extension it declares.
 * One that declares none, or sees every file, applies to any path.
 *
 * @param {QualityGate} gate - Gate to test.
 * @param {readonly string[]} paths - Paths the gate gets, deletions included.
 * @returns {boolean} False when there is no path.
 */
export function gateApplies(gate: QualityGate, paths: readonly string[]): boolean {
  const extensions = Array.isArray(gate.appliesTo) ? gate.appliesTo : [];
  const takesAny = extensions.length === 0 || seesEveryFile(gate);
  return paths.some((file) => takesAny || extensions.some((ext) => file.endsWith(ext)));
}

/**
 * Passing result of a gate that did not run.
 *
 * @param {QualityGate} gate - Gate skipped.
 * @returns {GateResult} Passed, no findings, zero files checked.
 */
function notApplicable(gate: QualityGate): GateResult {
  return {
    gate: gate.id,
    passed: true,
    severity: 'info',
    findings: [],
    stats: { filesChecked: 0, findingsCount: 0, durationMs: 0 },
  };
}

/**
 * Run one gate. Derive `passed` from the findings left after ignores; contain
 * any throw as critical `gate-error`, which no directive suppresses. A gate that
 * applies to no path does not run and passes. A gate that declares `noDirectives`
 * keeps every finding on a file it may see.
 *
 * @param {QualityGate} gate - Gate to run.
 * @param {GateScope} scope - Paths the gate runs on.
 * @returns {Promise<GateResult>} Gate's result.
 */
async function runGate(
  gate: QualityGate,
  { ignored, paths, context }: GateScope,
): Promise<GateResult> {
  if (!gateApplies(gate, paths)) {
    return notApplicable(gate);
  }
  const start = performance.now();
  try {
    const result = await gate.check(context);
    const reported = result.findings ?? [];
    const skipped = ignored([...new Set(reported.map((finding) => finding.file))]);
    const findings = gate.noDirectives
      ? reported.filter((finding) => !skipped.has(finding.file))
      : await applyIgnores(gate.id, reported, {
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
 * Run already-loaded gates against edited files, assemble report. A gate that
 * {@link gateApplies} rules out is reported passed and never called. Shared by
 * both loaders. The report names the files at least one gate could see.
 * A path the index deletes was tracked, so git does not ignore it, and only a
 * gate that declares `deletions` gets it.
 *
 * @param {string} rootDir - Absolute project root.
 * @param {readonly string[]} relativePaths - Edited paths relative to root.
 * @param {readonly QualityGate[]} gates - Gates to run.
 * @param {GateSeverity} blockOn - Lowest severity that blocks.
 * @param {CommitRun} [commit] - Given when the run covers the index.
 * @returns {Promise<HealthReport>} Report.
 */
export async function executeGates(
  rootDir: string,
  relativePaths: readonly string[],
  gates: readonly QualityGate[],
  blockOn: GateSeverity,
  commit?: CommitRun,
): Promise<HealthReport> {
  const given = relativePaths.map((file) => file.replace(/\\/g, '/'));
  const deleted = commit && new Set(commit.deleted);
  const withDeletions = [...given, ...(deleted ?? [])];
  const isPawIgnored = createNodePawIgnore(rootDir);
  const pawSkips: IgnoredPaths = (paths) => new Set(paths.filter((file) => isPawIgnored(file)));
  const gitSkips: IgnoredPaths = (paths) =>
    gitIgnored(rootDir, paths.filter((file) => !deleted?.has(file)));
  const general = scopeOf(rootDir, given, pawSkips, deleted);
  const seen = new Set(general.paths);
  const results: GateResult[] = [];
  for (const gate of gates) {
    const everyFile = seesEveryFile(gate);
    const scope =
      everyFile || gate.deletions
        ? scopeOf(
            rootDir,
            gate.deletions ? withDeletions : given,
            everyFile ? gitSkips : pawSkips,
            deleted,
          )
        : general;
    scope.paths.forEach((file) => seen.add(file));
    const result = await runGate(gate, scope);
    results.push(commit ? withApproval(gate, result, commit.approved) : result);
  }
  return assemble(results, withDeletions.filter((file) => seen.has(file)), blockOn);
}
