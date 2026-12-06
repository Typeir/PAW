/**
 * PAW CLI Formatters
 *
 * @fileoverview Render core reports to terminal lines: doctor, swarm plan
 * doctor, member brief, herd result. No I/O. Process shell in `main.ts` load
 * files, call core, print what these return.
 *
 * @module @paw/cli/domain/format
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type {
  BackendFreshness,
  BackendSyncReport,
  ConnectorRosterRow,
  DispatchResult,
  DoctorFinding,
  DoctorReport,
  HealthReport,
  MemberProof,
  ModuleStatus,
  PrunePlan,
  RoleDoctorRow,
  WorkEdge,
  WorkTaskDetail,
  WorkTaskRow,
  SwarmPlan,
  Violation,
} from '@paw/core';
import { freshnessText, listRow, proofFailures, renderBrief } from '@paw/core';
import { ansiPaint } from '@paw/cosmetics';
import type { ProviderInfo } from '@paw/daemon';

const GATE_FINDING_CAP = 25;
const VIOLATION_CAP = 40;

/**
 * Semantic painters from the shared palette, so cli, tui, and gui render one
 * color language.
 */
const PAINT = ansiPaint;

/**
 * Paint one help line: `[optional]` amber italic, `<param>` sage italic, hook
 * event names cyan bold, PAW concepts (pawd, `.paw/` paths, `.swarm.mjs`) cyan,
 * cross-domain tech terms (TLS, JSON) muted magenta, `--flag` grey, the leading
 * command verb bold. One combined pass, first match wins, so tokens never nest;
 * longer path tokens sit before their prefixes.
 *
 * @param {string} line - Plain help line.
 * @returns {string} Painted line.
 */
function paintHelpLine(line: string): string {
  const tokens = line.replace(
    /(\[[^\]]*\])|(<[^>]*>)|(tool\.pre|tool\.post|prompt\.submitted|session\.end)|(\.paw\/config\.json|\.swarm\.mjs|\.paw\/|\bpawd\b)|(\bTLS\b|\bJSON\b)|(--[a-z][a-z-]*)/g,
    (_match, optional: string, param: string, event: string, concept: string, tech: string, flag: string) => {
      if (optional !== undefined) {
        return PAINT.optional(optional);
      }
      if (param !== undefined) {
        return PAINT.param(param);
      }
      if (event !== undefined) {
        return PAINT.event(event);
      }
      if (concept !== undefined) {
        return PAINT.concept(concept);
      }
      if (tech !== undefined) {
        return PAINT.tech(tech);
      }
      return PAINT.flag(flag);
    },
  );
  return tokens
    .replace(/^ {2}([a-z][a-z-]*)/, (_m, verb: string) => `  ${PAINT.verb(verb)}`)
    .replace(/^paw /, `${PAINT.verb('paw')} `);
}

/**
 * Render the command list `paw` with no command prints. Painted with ANSI when
 * `color` is true; the caller decides from the stream (TTY, `NO_COLOR`).
 *
 * @param {boolean} [color] - Paint the lines with ANSI styles.
 * @returns {string[]} Usage lines.
 */
export function formatHelp(color = false): string[] {
  const lines = [
    'paw — agent enforcement and swarm orchestration',
    '',
    'usage: paw <command> [args]',
    '',
    '  check                          read a tool call as JSON on stdin, print allow or block (exit 0/2)',
    '  hook --copilot <event>         entry point the editor agent hooks call; runs enforcement for',
    '                                 one event: tool.pre, tool.post, prompt.submitted, session.end',
    '  daemon status|stop             show or stop the background PAW process (pawd) for this repository',
    '  gates [--staged] [files…]      run the quality gates on changed files, report violations',
    '  init [--merge|--override]      set up PAW in this repository: .paw/config.json, .paw/.gitignore,',
    '                                 and a git pre-commit hook that runs paw gates --staged',
    '  sync [--dry-run]               re-run init, keeping existing config, and remove files an older',
    '                                 PAW copied into .paw/; files PAW did not write are kept',
    '  violations [list|prune [file]] list recorded violations, or clear them',
    '  config [show|bind|unbind|model] …  show role bindings, bind or unbind a role, or declare a',
    '                                 model: config model <id> --context N --max-output N --cost <tier>',
    '  config model remove <id>       remove a declared model no role is bound to',
    '  providers [list]               list model providers (no keys) and the steps a live run lacks',
    '  providers add <name> --base-url <url> --model <id> [--type openai|azure|anthropic]',
    '                                 add or replace a provider; the key is read from stdin or a',
    '                                 hidden prompt, never from the command line',
    '  providers remove <name>        delete a provider',
    '  connectors [enable|disable <id>]  list the connector catalogue, or turn one on or off',
    '  modules [enable|disable|install|uninstall <id>]  list the module catalogue, turn one on or',
    '                                 off, clone one into .paw/modules (--from overrides the',
    '                                 source), or remove an installed, disabled one',
    '  tasks [<id>] [--related]       list the work graph, one task, or one task and everything',
    '                                 connected to it; needs the paw-agile module enabled',
    '  tasks sync [--full]            pull every enabled backend connector into .paw/tasks.json:',
    '                                 a delta since the last sync, or a full sweep with --full',
    '  doctor <config.json>           check a config file: every role bound to a capable model',
    '  swarm doctor|show|run <plan>   validate, preview, or run a multi-agent swarm plan (.swarm.mjs)',
    '    run flags: --live --full --no-gates --ui --context a,b --concurrency N --max-tokens N',
    '  ui [plan.swarm.mjs]            start the console for this repository: desktop shell,',
    '                                 browser as fallback; --headless only prints the URL',
    '    flags: --run --live --no-gates --headless --read-only --port N --root DIR --attach <pid>',
    '  tui [config.json] [plan]       open the keyboard-driven terminal console',
    '  trust [--dry-run]              trust the local TLS certificate, so browsers open the console',
    '                                 without a warning',
    '',
    'paw help prints this list.',
  ];
  return color ? lines.map(paintHelpLine) : lines;
}

/**
 * Render mark for boolean status.
 *
 * @param {boolean} ok - The status.
 * @returns {string} `✓` or `✗`.
 */
function mark(ok: boolean): string {
  return ok ? '✓' : '✗';
}

/**
 * Render one line per role doctor row: mark, binding, and the reasons a
 * binding falls short. Shared by `paw doctor` and `paw config show`.
 *
 * @param {readonly RoleDoctorRow[]} rows - Rows from `doctorRoles` or `doctorConfigRoles`.
 * @returns {string[]} Terminal lines, each indented two spaces.
 */
export function formatRoleRows(rows: readonly RoleDoctorRow[]): string[] {
  return rows.map((row) => {
    const bound = row.boundTo ?? '(unbound)';
    const detail =
      row.satisfaction && !row.satisfaction.ok
        ? ` — ${row.satisfaction.reasons.join('; ')}`
        : '';
    const optional = row.optional ? ' [optional]' : '';
    return `  ${mark(!row.blocking)} role ${row.role} → ${bound}${optional}${detail}`;
  });
}

/**
 * Render unified doctor report.
 *
 * @param {DoctorReport} report - Report from `runDoctor`.
 * @returns {string[]} Terminal lines.
 */
export function formatDoctor(report: DoctorReport): string[] {
  return [
    `doctor: ${report.ok ? 'ready' : 'NOT READY'}`,
    ...report.config.map((problem) => `  ✗ config.${problem.field}: ${problem.message}`),
    ...formatRoleRows(report.roles),
  ];
}

/**
 * Render gate run's health report as terminal lines: one-line summary, then
 * each failing gate with its findings, capped.
 *
 * @param {HealthReport} report - Report from gate runner.
 * @returns {string[]} Terminal lines.
 */
export function formatGateReport(report: HealthReport): string[] {
  const { summary } = report;
  const lines = [
    `gates: ${report.overall} · ${summary.passed}/${summary.totalGates} gate(s) · ${summary.totalFindings} finding(s)`,
  ];
  for (const gate of report.gates) {
    if (gate.passed) {
      continue;
    }
    lines.push(`  ${mark(false)} ${gate.gate} (${gate.severity}) — ${gate.findings.length} finding(s)`);
    for (const finding of gate.findings.slice(0, GATE_FINDING_CAP)) {
      const at = finding.line !== undefined ? `${finding.file}:${finding.line}` : finding.file;
      const own = finding.severity ?? gate.severity;
      const label = own === gate.severity ? '' : ` (${own})`;
      lines.push(`      ${at}  ${finding.rule}: ${finding.message}${label}`);
    }
    if (gate.findings.length > GATE_FINDING_CAP) {
      lines.push(`      …and ${gate.findings.length - GATE_FINDING_CAP} more`);
    }
  }
  if (report.overall === 'PASS') {
    lines.push(
      `  ${mark(true)} ${summary.failed === 0 ? 'all gates clean' : `no finding blocks (blockOn: ${report.blockOn})`}`,
    );
  }
  return lines;
}

/**
 * Render the connector roster, enabled state first on each row.
 *
 * @param {readonly ConnectorRosterRow[]} roster - Catalogue with enabled state.
 * @returns {string[]} Terminal lines.
 */
export function formatConnectors(roster: readonly ConnectorRosterRow[]): string[] {
  const on = roster.filter((row) => row.enabled).length;
  return [
    `connectors: ${on} of ${roster.length} enabled`,
    ...roster.map(
      (row) =>
        `  ${row.enabled ? 'on ' : 'off'} ${row.id} · ${row.kind} · ${row.description}${
          row.requires.length === 0 ? '' : ` · needs ${row.requires.join(', ')}`
        }`,
    ),
  ];
}

/**
 * One provider line: name, wire type, endpoint, model, and key length; or name and parse failure.
 *
 * @param {ProviderInfo} row - Key-free roster row.
 * @returns {string} Terminal line.
 */
function providerLine(row: ProviderInfo): string {
  if (row.error !== undefined) {
    return `  ${row.name} · does not parse: ${row.error}`;
  }
  const model = row.model === undefined ? 'no model' : `model ${row.model}`;
  return `  ${row.name} · ${row.type} · ${row.baseUrl} · ${model} · key ${row.keyChars} chars`;
}

/**
 * Render the provider roster, key-free, then one line per hint.
 *
 * @param {readonly ProviderInfo[]} roster - Rows from `listProviders`.
 * @param {readonly string[]} hints - Steps a live run lacks, from `providerHints`.
 * @returns {string[]} Terminal lines.
 */
export function formatProviders(roster: readonly ProviderInfo[], hints: readonly string[]): string[] {
  return [
    roster.length === 0 ? 'providers: none configured' : `providers: ${roster.length} configured`,
    ...roster.map(providerLine),
    ...hints.map((hint) => `  hint: ${hint}`),
  ];
}

/**
 * Render the work graph, one line per task, indented by depth, under one line
 * per enabled backend's last sync. Each line names the task's own parents and
 * children, so a task with two parents appears once.
 *
 * @param {readonly Omit<WorkTaskRow, 'fields'>[]} rows - Rows, parents before children.
 * @param {readonly string[]} refusals - Edges the kernel refused.
 * @param {readonly WorkEdge[]} [loops] - Ring-closing edges; default none.
 * @param {readonly WorkEdge[]} [dangling] - Edges naming an absent task; default none.
 * @param {readonly BackendFreshness[]} [backends] - Enabled backends; default none.
 * @returns {string[]} Terminal lines.
 */
export function formatTasks(
  rows: readonly Omit<WorkTaskRow, 'fields'>[],
  refusals: readonly string[],
  loops: readonly WorkEdge[] = [],
  dangling: readonly WorkEdge[] = [],
  backends: readonly BackendFreshness[] = [],
): string[] {
  const edges = (ids: readonly string[]): string => (ids.length === 0 ? '—' : ids.join(', '));
  const lines = [
    `tasks: ${rows.length} in the graph`,
    ...backends.map((backend) => `backend ${backend.connector} · ${freshnessText(backend)}`),
    ...rows.map(
      (row) =>
        `${'  '.repeat(row.depth + 1)}${row.id}${row.orphan ? ' (orphan)' : ''}  ${row.title}` +
        `  ↑ ${edges(row.parents)}  ↓ ${edges(row.children)}  ${row.rollup}`,
    ),
  ];
  if (loops.length > 0) {
    lines.push(
      `loops: ${loops.length} declared, not walked`,
      ...loops.map((edge) => `  ${edge.parent} → ${edge.child}`),
    );
  }
  if (dangling.length > 0) {
    lines.push(
      `dangling: ${dangling.length} naming an absent task`,
      ...dangling.map((edge) => `  ${edge.parent} → ${edge.child}`),
    );
  }
  if (refusals.length === 0) {
    return lines;
  }
  return [...lines, `refused: ${refusals.length}`, ...refusals.map((why) => `  ${why}`)];
}

/**
 * Render backend sync reports: counts and skipped elements per sync, the reason per refusal.
 *
 * @param {readonly BackendSyncReport[]} reports - Reports, catalogue order; empty when no backend is enabled.
 * @returns {string[]} Terminal lines.
 */
export function formatSyncReports(reports: readonly BackendSyncReport[]): string[] {
  if (reports.length === 0) {
    return [
      'tasks sync: no backend connector is enabled; paw connectors lists them, paw connectors enable <id> turns one on',
    ];
  }
  return reports.flatMap((report) =>
    report.ok
      ? [
          `tasks sync: ${report.connector} ${report.mode}, ${report.pulled} pulled, ${report.removed} removed`,
          ...report.refusals.map((reason) => `  skipped: ${reason}`),
        ]
      : [`tasks sync: ${report.connector} refused: ${report.reason}`],
  );
}

/**
 * Render one task, and with `related` every task above and below it.
 *
 * @param {WorkTaskDetail} detail - The task with its ancestors and descendants.
 * @param {boolean} related - Include the ancestor and descendant blocks.
 * @returns {string[]} Terminal lines.
 */
export function formatTaskDetail(detail: WorkTaskDetail, related: boolean): string[] {
  const { row } = detail;
  const edges = (ids: readonly string[]): string => (ids.length === 0 ? '—' : ids.join(', '));
  const block = (label: string, rows: readonly WorkTaskRow[]): string[] => [
    '',
    `${label}: ${rows.length}`,
    ...rows.map((each) => `  ${each.id}  ${each.title}`),
  ];
  const asText = (list: readonly WorkEdge[]): string =>
    edges(list.map((edge) => `${edge.parent} → ${edge.child}`));
  const lines = [
    `task "${row.id}" — ${row.title}${row.orphan ? ' (orphan)' : ''}`,
    `  depth ${row.depth} · rollup ${row.rollup}`,
    `  link      ${listRow(row).link ?? '—'}`,
    `  parents   ${edges(row.parents)}`,
    `  children  ${edges(row.children)}`,
    `  loops     ${asText(detail.loops)}`,
    `  dangling  ${asText(detail.dangling)}`,
  ];
  if (!related) {
    return lines;
  }
  return [
    ...lines,
    ...block('ancestors', detail.ancestors),
    ...block('descendants', detail.descendants),
  ];
}

/**
 * Render the module catalogue: enabled state, whether the package resolves,
 * and the connectors each module carries.
 *
 * @param {readonly ModuleStatus[]} roster - Catalogue with enabled and resolved state.
 * @returns {string[]} Terminal lines.
 */
export function formatModules(roster: readonly ModuleStatus[]): string[] {
  const on = roster.filter((row) => row.enabled).length;
  return [
    `modules: ${on} of ${roster.length} enabled`,
    ...roster.flatMap((row) => [
      `  ${row.enabled ? 'on ' : 'off'} ${row.id} · ${row.resolved ? 'installed' : 'not installed'} · ${row.description}`,
      `      connectors: ${row.requiredBy.length === 0 ? 'none' : row.requiredBy.join(', ')}`,
    ]),
  ];
}

/**
 * Render outstanding-violations list, group by file, cap. Null result mean no
 * daemon answer.
 *
 * @param {{ violations?: Violation[] } | null} result - The `violations.list` reply.
 * @returns {string[]} Terminal lines.
 */
export function formatViolations(result: { violations?: Violation[] } | null): string[] {
  if (result === null) {
    return ['violations: no daemon is running for this repository'];
  }
  const violations = result.violations ?? [];
  if (violations.length === 0) {
    return ['violations: none outstanding'];
  }
  const byFile = new Map<string, Violation[]>();
  for (const v of violations) {
    const group = byFile.get(v.filePath) ?? [];
    group.push(v);
    byFile.set(v.filePath, group);
  }
  const lines = [`violations: ${violations.length} outstanding across ${byFile.size} file(s)`];
  let shown = 0;
  for (const [file, group] of byFile) {
    if (shown >= VIOLATION_CAP) {
      break;
    }
    lines.push(`  ${file}`);
    for (const v of group) {
      if (shown >= VIOLATION_CAP) {
        break;
      }
      lines.push(`    ${v.rule}: ${v.message}`);
      shown += 1;
    }
  }
  if (violations.length > shown) {
    lines.push(`  …and ${violations.length - shown} more`);
  }
  return lines;
}

/**
 * Render what `paw sync` removed from an older `.paw/` layout, and what it kept.
 *
 * @param {PrunePlan} plan - Plan from `applyPrune` or `readPrunePlan`.
 * @param {boolean} dryRun - Plan was not executed.
 * @returns {string[]} Terminal lines; empty when nothing was found.
 */
export function formatLegacyPrune(plan: PrunePlan, dryRun: boolean): string[] {
  const verb = dryRun ? 'would remove' : 'removed';
  return [
    ...plan.removes.map((path) => `  ${verb} ${path}`),
    ...plan.droppedKeys.map((key) => `  ${verb} key "${key}" from .paw/config.json`),
    ...plan.kept.map((file) => `  kept ${file.path} — ${file.reason}`),
  ];
}

/**
 * Render outcome of prune. Null result mean no daemon answer.
 *
 * @param {{ cleared?: number } | null} result - The `violations.prune` reply.
 * @param {string | null} file - File pruned, or null for all files.
 * @returns {string[]} Terminal lines.
 */
export function formatPruned(result: { cleared?: number } | null, file: string | null): string[] {
  if (result === null) {
    return ['prune: no daemon is running for this repository'];
  }
  return [`pruned ${result.cleared ?? 0} violation(s) — ${file ?? 'all files'}`];
}

/**
 * Render swarm plan's doctor findings.
 *
 * @param {string} name - The plan name.
 * @param {DoctorFinding[]} findings - Findings from `doctorPlan`.
 * @returns {string[]} Terminal lines.
 */
export function formatPlanDoctor(
  name: string,
  findings: DoctorFinding[],
): string[] {
  const ok = findings.every((f) => f.ok);
  const lines = [`plan ${name}: ${ok ? 'ok' : 'REFUSED'}`];
  for (const f of findings) {
    lines.push(`  ${mark(f.ok)} ${f.check}${f.detail ? ` — ${f.detail}` : ''}`);
  }
  return lines;
}

/**
 * Render one member's brief — terminal form of GUI's brief preview.
 * Callers pass composed dispatched prompt (brief plus attached context), or
 * fall back to member's rendered brief.
 *
 * @param {SwarmPlan<A>} plan - The plan.
 * @param {number} member - Zero-based member index.
 * @param {string} [text] - Text to show; default member's rendered brief.
 * @returns {string[]} The brief, header then body lines.
 */
export function formatBrief<A>(
  plan: SwarmPlan<A>,
  member: number,
  text: string = renderBrief(plan, member),
): string[] {
  return [`── ${plan.name} · member ${member} ──`, ...text.split('\n')];
}

/**
 * Render herd dispatch result.
 *
 * @param {DispatchResult} result - Result from `dispatchSwarm`.
 * @returns {string[]} Terminal lines.
 */
export function formatHerd(result: DispatchResult): string[] {
  if (!result.released) {
    return formatPlanDoctor('(release refused)', result.findings);
  }
  const done = result.outcomes.filter((o) => o.state === 'done').length;
  const skipped = result.outcomes.length - done;
  const lines = [`herd: ${done} done · ${skipped} skipped`];
  for (const o of result.outcomes) {
    lines.push(`  ${o.state === 'done' ? '✓' : '·'} member ${o.member} (${o.key})`);
  }
  return lines;
}

/**
 * Render the verdict on what a herd actually wrote. Members that ran and
 * declared no `expectFiles` are reported as unenforced rather than counted
 * as passes; every failed member is named with each reason `proofFailures` gives.
 *
 * @param {readonly MemberProof[]} proofs - Verdicts from `TargetLedger.prove`, judged against open violations.
 * @returns {string[]} Terminal lines.
 */
export function formatProof(proofs: readonly MemberProof[]): string[] {
  const proved = proofs.filter((p) => p.state === 'proved').length;
  const unproved = proofs.filter((p) => p.state === 'unproved').length;
  const violating = proofs.filter((p) => p.state === 'violating').length;
  if (proved + unproved + violating === 0) {
    return ['targets: not enforced — no member that ran declares expectFiles'];
  }
  const counts = `targets: ${proved} proved · ${unproved} unproved`;
  const lines = [violating === 0 ? counts : `${counts} · ${violating} with open violations`];
  for (const proof of proofs) {
    for (const why of proofFailures(proof)) {
      lines.push(`  ✗ member ${proof.member} (${proof.key}) — ${why}`);
    }
  }
  return lines;
}
