/**
 * PAW Gate Contract
 *
 * @fileoverview QualityGate contract. Come verbatim from legacy
 * `healthCheckTypes.ts`; consumer `.paw/gates/*.gate.*` files compile and run
 * unchanged. Gate be pure decision over {@link GateContext}; discovery,
 * loading, and execution live behind
 * {@link module:@paw/core/ports.GateRunner} port. Shapes every gate,
 * runner, and detector share.
 *
 * @module @paw/core/domain/gate
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

/**
 * Id of the gate that scans for secrets. It gets every file without declaring
 * `everyFile`.
 */
export const SECRETS_GATE_ID = 'secrets';

/**
 * Rule id of the finding a gate that threw leaves behind.
 */
export const GATE_ERROR_RULE = 'gate-error';

/**
 * Logical grouping for quality gates. Ports let run subsets of checks
 * (e.g. only `code-quality` gates).
 */
export type GatePort =
  | 'code-quality'
  | 'content-structure'
  | 'test-coverage'
  | 'build-integrity'
  | 'custom';

/**
 * A single quality gate. Implementations auto-discover from `.paw/gates/`.
 *
 * @interface QualityGate
 * @property {string} id - Unique kebab-case identifier.
 * @property {string} name - Human-readable display name.
 * @property {GatePort} port - Logical grouping.
 * @property {'critical' | 'warning'} severity - Base severity when this gate fail.
 * @property {string[]} appliesTo - File extensions this gate care about.
 * @property {boolean} [everyFile] - Get every file git does not ignore, and keep the findings on them; `.pawignore` and the built-in skips do not apply. Default false.
 * @property {boolean} [deletions] - Get the paths a commit deletes, in `changedFiles` only. Default false.
 * @property {boolean} [noDirectives] - Keep findings a `paw:gate:` directive covers, `*` included. Default false.
 * @property {boolean} [approvable] - The operator can let one refused commit through. Counts only with `noDirectives`, and never for the secrets gate. Default false.
 * @property {string[]} [dependsOn] - Gate IDs that must run before this one.
 */
export interface QualityGate {
  readonly id: string;
  readonly name: string;
  readonly port: GatePort;
  readonly severity: 'critical' | 'warning';
  readonly appliesTo: string[];
  readonly everyFile?: boolean;
  readonly deletions?: boolean;
  readonly noDirectives?: boolean;
  readonly approvable?: boolean;
  readonly dependsOn?: string[];
  check(context: GateContext): Promise<GateResult>;
}

/**
 * Execution context passed to every gate. Contain pre-resolved file lists, mode
 * flags, and git state.
 *
 * @interface GateContext
 * @property {string} rootDir - Project root absolute path.
 * @property {'full' | 'changed-only'} mode - Execution scope.
 * @property {ReadonlySet<string> | null} changedFiles - Changed file paths when scoped.
 * @property {boolean} staged - Whether scoped to git staging area only, as in a commit; false in a hook.
 */
export interface GateContext {
  readonly rootDir: string;
  readonly mode: 'full' | 'changed-only';
  readonly changedFiles: ReadonlySet<string> | null;
  readonly staged: boolean;
  targetFiles(appliesTo: string[], scanDirs?: string[]): Promise<string[]>;
  readFile(relativePath: string): Promise<string>;
  git(command: string): string;
}

/**
 * A single violation found by a gate.
 *
 * @interface GateFinding
 * @property {string} file - File path relative to project root.
 * @property {number} [line] - Line number (1-based).
 * @property {string} rule - Rule identifier within this gate.
 * @property {string} message - Human-readable violation description.
 * @property {string} [suggestion] - Actionable fix suggestion.
 * @property {'critical' | 'warning'} [severity] - Per-finding severity override.
 * @property {boolean} [indirectFix] - True if this finding cannot fix by editing violated file.
 */
export interface GateFinding {
  file: string;
  line?: number;
  rule: string;
  message: string;
  suggestion?: string;
  severity?: 'critical' | 'warning';
  indirectFix?: boolean;
}

/**
 * Execution statistics for a gate run.
 *
 * @interface GateStats
 * @property {number} filesChecked - Number of files examined.
 * @property {number} findingsCount - Number of findings.
 * @property {number} durationMs - Execution time in milliseconds.
 */
export interface GateStats {
  filesChecked: number;
  findingsCount: number;
  durationMs: number;
  [key: string]: number;
}

/**
 * Output from a single gate execution.
 *
 * @interface GateResult
 * @property {string} gate - Gate identifier.
 * @property {boolean} passed - True if no violation found.
 * @property {'critical' | 'warning' | 'info'} severity - Effective severity.
 * @property {GateFinding[]} findings - Individual violations.
 * @property {GateStats} stats - Execution statistics.
 * @property {boolean} [approvable] - Set by PAW in a commit run: the operator can approve a refusal.
 * @property {boolean} [approved] - Set by PAW in a commit run: passed by the operator's approval.
 */
export interface GateResult {
  gate: string;
  passed: boolean;
  severity: 'critical' | 'warning' | 'info';
  findings: GateFinding[];
  stats: GateStats;
  approvable?: boolean;
  approved?: boolean;
}

/**
 * Top-level report produced by gate runner.
 *
 * @interface HealthReport
 * @property {string} timestamp - ISO timestamp of run.
 * @property {'full' | 'changed-only'} mode - Execution mode.
 * @property {string[] | null} changedFiles - Changed file list when scoped.
 * @property {'PASS' | 'FAIL'} overall - Aggregate result.
 * @property {object} summary - Aggregate counters.
 * @property {GateResult[]} gates - Per-gate results.
 */
export interface HealthReport {
  timestamp: string;
  mode: 'full' | 'changed-only';
  changedFiles: string[] | null;
  overall: 'PASS' | 'FAIL';
  summary: {
    totalGates: number;
    passed: number;
    failed: number;
    totalFindings: number;
    hasCritical: boolean;
  };
  gates: GateResult[];
}

/**
 * Gate file names the loaders accept: import-loadable TS/JS modules.
 */
export const GATE_FILE = /\.gate\.(mts|cts|ts|mjs|cjs|js)$/;

/**
 * Count gate files directly inside a gates directory, as the loaders read it (not recursive).
 *
 * @param {readonly string[]} paths - Repo-relative file paths, `/`-separated.
 * @param {string} gatesDir - Repo-relative gates directory; a leading `./` and trailing `/` are ignored.
 * @returns {number} Paths whose parent is `gatesDir` and whose name matches {@link GATE_FILE}.
 */
export function countGateFiles(paths: readonly string[], gatesDir: string): number {
  const dir = gatesDir.replace(/^\.\//, '').replace(/\/+$/, '');
  return paths.filter((path) => {
    const slash = path.lastIndexOf('/');
    return path.slice(0, Math.max(slash, 0)) === dir && GATE_FILE.test(path.slice(slash + 1));
  }).length;
}
