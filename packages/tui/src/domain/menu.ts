/**
 * PAW TUI Menu Domain
 *
 * @fileoverview The menu the clack shell drives and the pure line builders each
 * action prints. The TUI is a guided front for the CLI: every action names the
 * CLI command that does the same thing, so the menu teaches the verbs it wraps.
 * Data shapes mirror the loaders in `infrastructure/main.ts`; no I/O here.
 *
 * @module @paw/tui/domain/menu
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import {
  clearBinding,
  freshnessText,
  memberCount,
  planKey,
  removeModel,
  renderBrief,
  setBinding,
  type ConfigDocument,
  type ConfigEdit,
  type DispatchResult,
  type SwarmPlan,
  type Violation,
} from '@paw/core';
import type {
  BackendSyncReport,
  ConnectorRosterRow,
  DoctorReport,
  HealthReport,
  ModuleStatus,
  RepoTaskView,
} from '@paw/core';

const GATE_FINDING_CAP = 8;
const VIOLATION_FILE_CAP = 8;

/**
 * Resident daemon self-report, same shape as `daemon.status` return.
 *
 * @interface DaemonStatus
 * @property {number} pid - Daemon process id.
 * @property {number} uptimeMs - Milliseconds since daemon start.
 * @property {string} health - Daemon health word.
 * @property {string} projectRoot - Repository daemon serve.
 */
export interface DaemonStatus {
  readonly pid: number;
  readonly uptimeMs: number;
  readonly health: string;
  readonly projectRoot: string;
}

/**
 * One look at daemon: running or not, plus violations it hold.
 *
 * @interface DaemonSnapshot
 * @property {DaemonStatus | null} status - Daemon self-report, or null when none run.
 * @property {Violation[]} violations - Violations it hold.
 */
export interface DaemonSnapshot {
  readonly status: DaemonStatus | null;
  readonly violations: readonly Violation[];
}

/**
 * One role and model it bound to, or null when unbound.
 *
 * @interface ConfigBinding
 * @property {string} role - Role id.
 * @property {string | null} bound - Model it bound to, or null.
 */
export interface ConfigBinding {
  readonly role: string;
  readonly bound: string | null;
}

/**
 * Repo model bindings as config view edit them.
 *
 * @interface ConfigSnapshot
 * @property {string[]} models - Declared model ids.
 * @property {ConfigBinding[]} bindings - One entry per role.
 */
export interface ConfigSnapshot {
  readonly models: readonly string[];
  readonly bindings: readonly ConfigBinding[];
}

/**
 * Data the shell load once for read-only actions.
 *
 * @interface TuiData
 * @property {DoctorReport} doctor - Unified doctor report.
 * @property {SwarmPlan<unknown> | null} plan - Loaded swarm plan, or null when the repository has none.
 * @property {DispatchResult | null} herd - Dispatch result, or null before release.
 */
export interface TuiData {
  readonly doctor: DoctorReport;
  readonly plan: SwarmPlan<unknown> | null;
  readonly herd: DispatchResult | null;
}

/**
 * Action ids the menu offer. Batch mode reads these same ids off stdin.
 */
export type ActionId =
  | 'doctor'
  | 'plan'
  | 'herd'
  | 'gates'
  | 'approvals'
  | 'daemon'
  | 'config'
  | 'connectors'
  | 'modules'
  | 'tasks'
  | 'sync'
  | 'quit';

/**
 * One menu entry.
 *
 * @interface MenuEntry
 * @property {ActionId} id - Action id; batch token.
 * @property {string} label - What the picker shows.
 * @property {string} hint - One-line description under the label.
 * @property {string | null} cli - CLI command that does the same thing; the line each action prints so the menu teaches the verb. Null for quit and for approvals, which only the operator's answer here gives.
 */
export interface MenuEntry {
  readonly id: ActionId;
  readonly label: string;
  readonly hint: string;
  readonly cli: string | null;
}

/**
 * Entries a repository can use; `plan` and `herd` need a plan.
 *
 * @param {readonly MenuEntry[]} menu - Entries, menu order.
 * @param {boolean} hasPlan - Whether a plan is loaded.
 * @returns {readonly MenuEntry[]} Usable entries, same order.
 */
export function usableEntries(menu: readonly MenuEntry[], hasPlan: boolean): readonly MenuEntry[] {
  return menu.filter(({ id }) => hasPlan || (id !== 'plan' && id !== 'herd'));
}

/**
 * The menu, in the order the picker shows it.
 */
export const MENU: readonly MenuEntry[] = [
  {
    id: 'doctor',
    label: 'doctor',
    hint: 'is PAW ready here — config, roles, models',
    cli: 'paw doctor .paw/config.json',
  },
  {
    id: 'plan',
    label: 'plan',
    hint: 'preview a member brief of the discovered plan',
    cli: 'paw swarm show <plan.swarm.mjs> <member>',
  },
  {
    id: 'herd',
    label: 'herd',
    hint: 'the dry-run herd result for the plan',
    cli: 'paw swarm run <plan.swarm.mjs>',
  },
  {
    id: 'gates',
    label: 'gates',
    hint: 'run the quality gates on working-tree changes',
    cli: 'paw gates',
  },
  {
    id: 'approvals',
    label: 'approvals',
    hint: 'let one commit pass a gate that refused it',
    cli: null,
  },
  {
    id: 'daemon',
    label: 'daemon',
    hint: 'status of the resident pawd and its violations',
    cli: 'paw daemon status',
  },
  {
    id: 'config',
    label: 'config',
    hint: 'role → model bindings and declared models in .paw/config.json',
    cli: 'paw config',
  },
  {
    id: 'connectors',
    label: 'connectors',
    hint: 'which connectors are on — host bridges, linters, and backends',
    cli: 'paw connectors',
  },
  {
    id: 'modules',
    label: 'modules',
    hint: 'which federated modules are on, and which connectors need them',
    cli: 'paw modules',
  },
  {
    id: 'tasks',
    label: 'tasks',
    hint: 'the work graph this repository describes, with each backend’s last sync',
    cli: 'paw tasks',
  },
  {
    id: 'sync',
    label: 'sync',
    hint: 'pull every enabled backend connector into .paw/tasks.json',
    cli: 'paw tasks sync',
  },
  { id: 'quit', label: 'quit', hint: 'leave', cli: null },
];

/**
 * The menu for one repository. `tasks` and `sync` are offered only where the
 * repository has a work model to show.
 *
 * @param {boolean} hasTasks - Whether the paw-agile module is enabled and installed here.
 * @returns {MenuEntry[]} Entries, menu order.
 */
export function menuFor(hasTasks: boolean): MenuEntry[] {
  return MENU.filter((entry) => hasTasks || (entry.id !== 'tasks' && entry.id !== 'sync'));
}

/**
 * Render the connector catalogue with each entry's enabled state.
 *
 * @param {readonly ConnectorRosterRow[]} roster - Catalogue with enabled state.
 * @returns {string[]} Panel lines.
 */
export function connectorLines(roster: readonly ConnectorRosterRow[]): string[] {
  return [
    `${roster.filter((row) => row.enabled).length} of ${roster.length} enabled`,
    '',
    ...roster.map(
      (row) =>
        `  ${row.enabled ? '✓' : '·'} ${row.id} (${row.kind}) — ${row.description}${
          row.requires.length === 0 ? '' : ` [needs ${row.requires.join(', ')}]`
        }`,
    ),
  ];
}

/**
 * Render the module catalogue with each entry's enabled state, whether its
 * package resolves, and the connectors it carries.
 *
 * @param {readonly ModuleStatus[]} roster - Catalogue with enabled and resolved state.
 * @returns {string[]} Panel lines.
 */
export function moduleLines(roster: readonly ModuleStatus[]): string[] {
  return [
    `${roster.filter((row) => row.enabled).length} of ${roster.length} enabled`,
    '',
    ...roster.flatMap((row) => [
      `  ${row.enabled ? '✓' : '·'} ${row.id} — ${row.resolved ? 'installed' : 'not installed'}`,
      `      ${row.description}`,
      `      connectors: ${row.requiredBy.length === 0 ? 'none' : row.requiredBy.join(', ')}`,
    ]),
  ];
}

/**
 * Render the work graph, one line per task, indented by depth and ending in its
 * tracker link when it has one, under one freshness line per enabled backend. A
 * module that is not enabled prints the verb that enables it and no rows.
 *
 * @param {RepoTaskView} panel - Module state, rows, backends, and refusals.
 * @returns {string[]} Panel lines.
 */
export function taskLines(panel: RepoTaskView): string[] {
  if (!panel.enabled) {
    return ['the paw-agile module is not enabled', '', 'cli: paw modules enable paw-agile'];
  }
  const edges = (ids: readonly string[]): string => (ids.length === 0 ? '—' : ids.join(', '));
  const lines = [
    `${panel.rows.length} tasks`,
    ...panel.backends.map((backend) => `  ${backend.connector} · ${freshnessText(backend)}`),
    '',
    ...panel.rows.map(
      (row) =>
        `${'  '.repeat(row.depth + 1)}${row.id}${row.orphan ? ' (orphan)' : ''} — ${row.title}` +
        `  ↑ ${edges(row.parents)}  ↓ ${edges(row.children)}  ${row.rollup}` +
        (row.link === null ? '' : `  ↗ ${row.link}`),
    ),
  ];
  if (panel.loops.length > 0) {
    lines.push(
      '',
      `loops: ${panel.loops.length} declared, not walked`,
      ...panel.loops.map((edge) => `  ${edge.parent} → ${edge.child}`),
    );
  }
  if (panel.dangling.length > 0) {
    lines.push(
      '',
      `dangling: ${panel.dangling.length} naming an absent task`,
      ...panel.dangling.map((edge) => `  ${edge.parent} → ${edge.child}`),
    );
  }
  if (panel.refusals.length === 0) {
    return lines;
  }
  return [...lines, '', `refused: ${panel.refusals.length}`, ...panel.refusals.map((w) => `  ${w}`)];
}

/**
 * Render one sync round: counts and skipped elements per synced backend, the
 * reason per refusal, and the verbs that enable a backend when none is.
 *
 * @param {readonly BackendSyncReport[]} reports - Reports, catalogue order.
 * @returns {string[]} Panel lines.
 */
export function syncLines(reports: readonly BackendSyncReport[]): string[] {
  if (reports.length === 0) {
    return ['no backend connector is enabled', '', 'cli: paw connectors', 'cli: paw connectors enable <id>'];
  }
  return reports.flatMap((report) =>
    report.ok
      ? [
          `${report.connector} · ${report.mode}, ${report.pulled} pulled, ${report.removed} removed`,
          ...report.refusals.map((reason) => `  skipped: ${reason}`),
        ]
      : [`${report.connector} · refused: ${report.reason}`],
  );
}

/**
 * Doctor lines: readiness, config problems, one row per role.
 *
 * @param {DoctorReport} report - Doctor report.
 * @returns {string[]} Lines.
 */
export function doctorLines(report: DoctorReport): string[] {
  const lines = [report.ok ? 'PAW is ready.' : 'PAW is NOT ready.', ''];
  for (const problem of report.config) {
    lines.push(`✗ config.${problem.field} — ${problem.message}`);
  }
  for (const row of report.roles) {
    const bound = row.boundTo ?? '(unbound)';
    const why =
      row.satisfaction && !row.satisfaction.ok
        ? ` (${row.satisfaction.reasons.join('; ')})`
        : '';
    lines.push(`${row.blocking ? '✗' : '✓'} ${row.role} → ${bound}${why}`);
  }
  return lines;
}

/**
 * Plan lines: header, member roster, one member's brief.
 *
 * @param {SwarmPlan<unknown>} plan - The plan.
 * @param {number} member - Member whose brief prints.
 * @returns {string[]} Lines.
 */
export function planLines(plan: SwarmPlan<unknown>, member: number): string[] {
  const count = memberCount(plan);
  const lines = [`plan: ${plan.name} · role ${plan.role} · ${count} members`, ''];
  for (let m = 0; m < count; m += 1) {
    lines.push(`${m === member ? '▸' : ' '} member ${m} — ${planKey(plan, m)}`);
  }
  lines.push('', `── brief · member ${member} ──`);
  lines.push(...renderBrief(plan, member).split('\n'));
  return lines;
}

/**
 * Herd lines: counts and one line per outcome; refusal lines when the doctor
 * refused release; a notice before any release.
 *
 * @param {DispatchResult | null} herd - Dispatch result, or null.
 * @returns {string[]} Lines.
 */
export function herdLines(herd: DispatchResult | null): string[] {
  if (herd === null) {
    return ['No herd released yet.'];
  }
  if (!herd.released) {
    const lines = ['Release REFUSED.', ''];
    for (const f of herd.findings) {
      lines.push(`${f.ok ? '✓' : '✗'} ${f.check}${f.detail ? ` — ${f.detail}` : ''}`);
    }
    return lines;
  }
  const done = herd.outcomes.filter((o) => o.state === 'done').length;
  const lines = [`${done} done · ${herd.outcomes.length - done} skipped`, ''];
  for (const o of herd.outcomes) {
    lines.push(`${o.state === 'done' ? '✓' : '·'} member ${o.member} (${o.key})`);
  }
  return lines;
}

/**
 * Gate lines: summary, failing gates with capped findings, clean notice when
 * everything passed.
 *
 * @param {HealthReport} report - Gate run report.
 * @returns {string[]} Lines.
 */
export function gatesLines(report: HealthReport): string[] {
  const { summary } = report;
  const lines = [
    `${report.overall} · ${summary.passed}/${summary.totalGates} gate(s) · ${summary.totalFindings} finding(s)`,
    '',
  ];
  for (const gate of report.gates) {
    if (gate.passed) {
      continue;
    }
    lines.push(`✗ ${gate.gate} (${gate.severity}) — ${gate.findings.length}`);
    for (const finding of gate.findings.slice(0, GATE_FINDING_CAP)) {
      const at = finding.line !== undefined ? `${finding.file}:${finding.line}` : finding.file;
      lines.push(`   ${at}  ${finding.rule}`);
    }
    if (gate.findings.length > GATE_FINDING_CAP) {
      lines.push(`   …and ${gate.findings.length - GATE_FINDING_CAP} more`);
    }
  }
  if (report.gates.every((gate) => gate.passed)) {
    lines.push('✓ all gates clean');
  }
  return lines;
}

/**
 * Outstanding violations grouped by file, capped.
 *
 * @param {readonly Violation[]} violations - Outstanding violations.
 * @returns {string[]} Lines.
 */
function violationLines(violations: readonly Violation[]): string[] {
  const byFile = new Map<string, Set<string>>();
  for (const v of violations) {
    const rules = byFile.get(v.filePath) ?? new Set<string>();
    rules.add(v.rule);
    byFile.set(v.filePath, rules);
  }
  const files = [...byFile.entries()];
  const lines = [`${violations.length} outstanding across ${files.length} file(s):`, ''];
  for (const [file, rules] of files.slice(0, VIOLATION_FILE_CAP)) {
    lines.push(`✗ ${file}  (${[...rules].join(', ')})`);
  }
  if (files.length > VIOLATION_FILE_CAP) {
    lines.push(`…and ${files.length - VIOLATION_FILE_CAP} more file(s)`);
  }
  return lines;
}

/**
 * Daemon lines: not-running notice, or status plus held violations.
 *
 * @param {DaemonSnapshot} snapshot - Daemon look.
 * @returns {string[]} Lines.
 */
export function daemonLines(snapshot: DaemonSnapshot): string[] {
  if (snapshot.status === null) {
    return ['No daemon is running for this repository.'];
  }
  const { status, violations } = snapshot;
  const lines = [
    `● running · pid ${status.pid} · up ${Math.floor(status.uptimeMs / 1000)}s · ${status.health}`,
    '',
  ];
  if (violations.length === 0) {
    lines.push('No outstanding violations.');
    return lines;
  }
  lines.push(...violationLines(violations));
  return lines;
}

/**
 * Config lines: declared models, one row per role binding.
 *
 * @param {ConfigSnapshot} config - Bindings snapshot.
 * @returns {string[]} Lines.
 */
export function configLines(config: ConfigSnapshot): string[] {
  const models = config.models.length === 0 ? '(none declared)' : config.models.join(', ');
  const lines = [`models: ${models}`, ''];
  for (const binding of config.bindings) {
    lines.push(`  ${binding.role} → ${binding.bound ?? '(unbound)'}`);
  }
  return lines;
}

/**
 * One edit the config picker chose.
 */
export type ConfigPick =
  | { readonly kind: 'bind'; readonly role: string; readonly model: string }
  | { readonly kind: 'unbind'; readonly role: string }
  | { readonly kind: 'remove'; readonly model: string };

/**
 * Run the core edit a config pick names.
 *
 * @param {ConfigDocument} config - Current document.
 * @param {ConfigPick} pick - The chosen edit.
 * @returns {ConfigEdit} Next document, or the engine's refusal.
 */
export function configEditFor(config: ConfigDocument, pick: ConfigPick): ConfigEdit {
  if (pick.kind === 'bind') {
    return setBinding(config, pick.role, pick.model);
  }
  return pick.kind === 'unbind' ? clearBinding(config, pick.role) : removeModel(config, pick.model);
}

/**
 * Line reporting a refused edit.
 *
 * @param {ConfigEdit} edit - Edit outcome.
 * @returns {string[]} `✗ <reason>` when refused; empty when it applied.
 */
export function refusalLines(edit: ConfigEdit): string[] {
  return edit.ok ? [] : [`✗ ${edit.reason}`];
}
