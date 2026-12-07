/**
 * PAW CLI formatter tests.
 *
 * @fileoverview Cover every formatter branch: ready and not-ready doctor with
 * config and role problems, role rows, ok and refused plan doctor, member
 * brief, released and refused herd, and the target proof that separates a herd
 * that ran from one that produced. `format.ts` reach 100%.
 *
 * @module @paw/cli/test/unit/format
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import type {
  DispatchResult,
  DoctorReport,
  HealthReport,
  MemberProof,
  SwarmPlan,
} from '@paw/core';
import {
  formatBrief,
  formatDoctor,
  formatGateReport,
  formatHelp,
  formatHerd,
  formatLegacyPrune,
  formatPlanDoctor,
  formatProof,
  formatProviders,
  formatPruned,
  formatRoleRows,
  formatViolations,
} from '../../src/domain/format.js';

describe('formatHelp', () => {
  it('lists every routed command with a usage line', () => {
    const lines = formatHelp();
    expect(lines[0]).toContain('paw');
    expect(lines).toContain('usage: paw <command> [args]');
    for (const verb of [
      'check',
      'hook',
      'daemon',
      'gates',
      'init',
      'sync',
      'violations',
      'config',
      'doctor',
      'swarm',
      'ui',
      'tui',
      'trust',
      'providers',
    ]) {
      expect(lines.some((line) => line.trimStart().startsWith(verb))).toBe(true);
    }
  });

  it('is plain by default, so pipes and logs carry no escape codes', () => {
    expect(formatHelp().join('\n')).not.toContain('\x1b[');
  });

  it('paints verbs bold, flags grey, params sage, optionals amber, events cyan', () => {
    const painted = formatHelp(true).join('\n');
    expect(painted).toContain('  \x1b[1mcheck\x1b[0m');
    expect(painted).toContain('\x1b[38;5;245m--copilot\x1b[0m');
    expect(painted).toContain('\x1b[3;38;5;108m<event>\x1b[0m');
    expect(painted).toContain('\x1b[3;38;5;179m[--dry-run]\x1b[0m');
    expect(painted).toContain('\x1b[1;38;5;73mtool.pre\x1b[0m');
    expect(painted).toContain('\x1b[1mpaw\x1b[0m — agent enforcement');
  });

  it('paints PAW concepts cyan and tech terms magenta, longest path first', () => {
    const painted = formatHelp(true).join('\n');
    expect(painted).toContain('\x1b[38;5;73mpawd\x1b[0m');
    expect(painted).toContain('\x1b[38;5;73m.paw/\x1b[0m');
    expect(painted).toContain('\x1b[38;5;73m.paw/config.json\x1b[0m');
    expect(painted).toContain('\x1b[38;5;73m.swarm.mjs\x1b[0m');
    expect(painted).toContain('\x1b[38;5;175mTLS\x1b[0m');
    expect(painted).toContain('\x1b[38;5;175mJSON\x1b[0m');
    // The config.json path never splits into a .paw/ prefix + bare json.
    expect(painted).not.toContain('.paw/\x1b[0mconfig');
  });
});

describe('formatViolations', () => {
  it('reports no daemon on a null result', () => {
    expect(formatViolations(null)).toEqual(['violations: no daemon is running for this repository']);
  });

  it('reports an empty backlog', () => {
    expect(formatViolations({ violations: [] })).toEqual(['violations: none outstanding']);
  });

  it('treats a missing violations field as empty', () => {
    expect(formatViolations({})).toEqual(['violations: none outstanding']);
  });

  it('groups outstanding violations by file', () => {
    expect(
      formatViolations({
        violations: [
          { id: 1, filePath: 'src/a.ts', rule: 'no-any', message: 'no any', indirectFix: false },
          { id: 2, filePath: 'src/a.ts', rule: 'no-console', message: 'no log', indirectFix: false },
          { id: 3, filePath: 'src/b.ts', rule: 'jsdoc', message: 'missing', indirectFix: false },
        ],
      }),
    ).toEqual([
      'violations: 3 outstanding across 2 file(s)',
      '  src/a.ts',
      '    no-any: no any',
      '    no-console: no log',
      '  src/b.ts',
      '    jsdoc: missing',
    ]);
  });

  it('caps a large backlog across many files and summarises the overflow', () => {
    const violations = Array.from({ length: 50 }, (_, i) => ({
      id: i,
      filePath: `src/f${i}.ts`,
      rule: 'r',
      message: 'm',
      indirectFix: false,
    }));
    const out = formatViolations({ violations });
    expect(out[0]).toBe('violations: 50 outstanding across 50 file(s)');
    expect(out).toContain('  …and 10 more');
  });

  it('caps within a single busy file', () => {
    const violations = Array.from({ length: 50 }, (_, i) => ({
      id: i,
      filePath: 'src/a.ts',
      rule: 'r',
      message: `m${i}`,
      indirectFix: false,
    }));
    const out = formatViolations({ violations });
    expect(out[0]).toBe('violations: 50 outstanding across 1 file(s)');
    expect(out.filter((l) => l.startsWith('    r: ')).length).toBe(40);
    expect(out).toContain('  …and 10 more');
  });
});

describe('formatPruned', () => {
  it('reports no daemon on a null result', () => {
    expect(formatPruned(null, null)).toEqual(['prune: no daemon is running for this repository']);
  });

  it('reports an all-files prune', () => {
    expect(formatPruned({ cleared: 3 }, null)).toEqual(['pruned 3 violation(s) — all files']);
  });

  it('treats a missing cleared field as zero', () => {
    expect(formatPruned({}, null)).toEqual(['pruned 0 violation(s) — all files']);
  });

  it('reports a single-file prune', () => {
    expect(formatPruned({ cleared: 1 }, 'src/a.ts')).toEqual(['pruned 1 violation(s) — src/a.ts']);
  });
});

/**
 * Build health report with defaults. `over` override named fields.
 *
 * @param {Partial<HealthReport>} over - Fields to override.
 * @returns {HealthReport} The report.
 */
const gateReport = (over: Partial<HealthReport> = {}): HealthReport => ({
  timestamp: 't',
  mode: 'full',
  changedFiles: null,
  blockOn: 'critical',
  overall: 'PASS',
  summary: { totalGates: 0, passed: 0, failed: 0, totalFindings: 0, hasCritical: false },
  gates: [],
  ...over,
});

describe('formatGateReport', () => {
  it('renders a clean run', () => {
    const report = gateReport({
      overall: 'PASS',
      summary: { totalGates: 2, passed: 2, failed: 0, totalFindings: 0, hasCritical: false },
      gates: [
        { gate: 'a', passed: true, severity: 'critical', findings: [], stats: { filesChecked: 1, findingsCount: 0, durationMs: 0 } },
        { gate: 'b', passed: true, severity: 'warning', findings: [], stats: { filesChecked: 1, findingsCount: 0, durationMs: 0 } },
      ],
    });
    expect(formatGateReport(report)).toEqual([
      'gates: PASS · 2/2 gate(s) · 0 finding(s)',
      '  ✓ all gates clean',
    ]);
  });

  it('lists each failing gate with located and unlocated findings', () => {
    const report = gateReport({
      overall: 'FAIL',
      summary: { totalGates: 2, passed: 1, failed: 1, totalFindings: 2, hasCritical: true },
      gates: [
        { gate: 'ok', passed: true, severity: 'warning', findings: [], stats: { filesChecked: 1, findingsCount: 0, durationMs: 0 } },
        {
          gate: 'no-bad',
          passed: false,
          severity: 'critical',
          findings: [
            { file: 'src/a.ts', line: 3, rule: 'no-bad', message: 'bad' },
            { file: 'src/b.ts', rule: 'no-bad', message: 'worse' },
          ],
          stats: { filesChecked: 2, findingsCount: 2, durationMs: 0 },
        },
      ],
    });
    expect(formatGateReport(report)).toEqual([
      'gates: FAIL · 1/2 gate(s) · 2 finding(s)',
      '  ✗ no-bad (critical) — 2 finding(s)',
      '      src/a.ts:3  no-bad: bad',
      '      src/b.ts  no-bad: worse',
    ]);
  });

  it('says that nothing blocks when only warnings are left', () => {
    const report = gateReport({
      summary: { totalGates: 1, passed: 0, failed: 1, totalFindings: 1, hasCritical: false },
      gates: [
        {
          gate: 'lint',
          passed: false,
          severity: 'critical',
          findings: [{ file: 'src/a.ts', rule: 'soft', message: 'nit', severity: 'warning' }],
          stats: { filesChecked: 1, findingsCount: 1, durationMs: 0 },
        },
      ],
    });
    expect(formatGateReport(report)).toEqual([
      'gates: PASS · 0/1 gate(s) · 1 finding(s)',
      '  ✗ lint (critical) — 1 finding(s)',
      '      src/a.ts  soft: nit (warning)',
      '  ✓ no finding blocks (blockOn: critical)',
    ]);
  });

  it('caps findings and summarises the overflow', () => {
    const findings = Array.from({ length: 30 }, (_, i) => ({
      file: `src/f${i}.ts`,
      line: 1,
      rule: 'r',
      message: 'm',
    }));
    const report = gateReport({
      overall: 'FAIL',
      summary: { totalGates: 1, passed: 0, failed: 1, totalFindings: 30, hasCritical: true },
      gates: [{ gate: 'g', passed: false, severity: 'critical', findings, stats: { filesChecked: 30, findingsCount: 30, durationMs: 0 } }],
    });
    const out = formatGateReport(report);
    expect(out[0]).toBe('gates: FAIL · 0/1 gate(s) · 30 finding(s)');
    expect(out).toContain('      …and 5 more');
    expect(out.filter((l) => l.startsWith('      src/'))).toHaveLength(25);
  });
});

describe('formatDoctor', () => {
  it('renders a ready install', () => {
    const report: DoctorReport = {
      ok: true,
      config: [],
      roles: [
        { role: 'edit.apply', optional: false, boundTo: 'ds-flash', satisfaction: { ok: true, reasons: [] }, blocking: false },
      ],
    };
    expect(formatDoctor(report)).toEqual([
      'doctor: ready',
      '  ✓ role edit.apply → ds-flash',
    ]);
  });

  it('renders config problems and a blocking, unsatisfied role', () => {
    const report: DoctorReport = {
      ok: false,
      config: [{ field: 'connector', message: 'unknown connector "x"' }],
      roles: [
        { role: 'edit.apply', optional: false, boundTo: 'weak', satisfaction: { ok: false, reasons: ['requires tool calls'] }, blocking: true },
        { role: 'memory.draft', optional: true, boundTo: null, satisfaction: null, blocking: false },
      ],
    };
    const out = formatDoctor(report);
    expect(out[0]).toBe('doctor: NOT READY');
    expect(out).toContain('  ✗ config.connector: unknown connector "x"');
    expect(out).toContain('  ✗ role edit.apply → weak — requires tool calls');
    expect(out).toContain('  ✓ role memory.draft → (unbound) [optional]');
  });
});

describe('formatPlanDoctor', () => {
  it('renders an ok plan', () => {
    expect(formatPlanDoctor('p', [{ check: 'count', ok: true }])).toEqual([
      'plan p: ok',
      '  ✓ count',
    ]);
  });

  it('renders a refused plan with detail', () => {
    const out = formatPlanDoctor('p', [
      { check: 'count', ok: true },
      { check: 'file-conflict', ok: false, detail: 'two members target x' },
    ]);
    expect(out[0]).toBe('plan p: REFUSED');
    expect(out).toContain('  ✗ file-conflict — two members target x');
  });
});

const plan: SwarmPlan<{ n: number }> = {
  name: 'demo',
  role: 'edit.apply',
  args: { n: 1 },
  members: 1,
  brief: () => 'line one\nline two',
};

describe('formatBrief', () => {
  it('renders the header and each brief line', () => {
    expect(formatBrief(plan, 0)).toEqual([
      '── demo · member 0 ──',
      'line one',
      'line two',
    ]);
  });
});

describe('formatHerd', () => {
  it('renders a released herd with done and skipped members', () => {
    const result: DispatchResult = {
      released: true,
      findings: [],
      outcomes: [
        { member: 0, key: 'k0', state: 'done', content: 'x' },
        { member: 1, key: 'k1', state: 'skipped' },
      ],
    };
    expect(formatHerd(result)).toEqual([
      'herd: 1 done · 1 skipped',
      '  ✓ member 0 (k0)',
      '  · member 1 (k1)',
    ]);
  });

  it('counts and marks a failed member apart from skipped ones', () => {
    const result: DispatchResult = {
      released: true,
      findings: [],
      outcomes: [
        { member: 0, key: 'k0', state: 'done', content: 'x' },
        { member: 1, key: 'k1', state: 'failed', reason: 'Timeout after 600000ms waiting for session.idle' },
        { member: 2, key: 'k2', state: 'skipped' },
      ],
    };
    expect(formatHerd(result)).toEqual([
      'herd: 1 done · 1 skipped · 1 failed',
      '  ✓ member 0 (k0)',
      '  ✗ member 1 (k1) failed',
      '  · member 2 (k2)',
    ]);
  });

  it('falls back to the plan doctor when release was refused', () => {
    const result: DispatchResult = {
      released: false,
      findings: [{ check: 'count', ok: false, detail: 'member count is 0' }],
      outcomes: [],
    };
    expect(formatHerd(result)[0]).toBe('plan (release refused): REFUSED');
  });
});

describe('formatRoleRows', () => {
  it('marks an optional role so an unbound one reads as deliberate', () => {
    expect(
      formatRoleRows([
        {
          role: 'memory.draft',
          optional: true,
          boundTo: null,
          satisfaction: null,
          blocking: false,
        },
      ]),
    ).toEqual(['  ✓ role memory.draft → (unbound) [optional]']);
  });

  it('names every reason a required binding falls short', () => {
    expect(
      formatRoleRows([
        {
          role: 'edit.apply',
          optional: false,
          boundTo: 'small',
          satisfaction: { ok: false, reasons: ['max output 4096 < required 8192'] },
          blocking: true,
        },
      ]),
    ).toEqual(['  ✗ role edit.apply → small — max output 4096 < required 8192']);
  });
});

describe('formatProof', () => {
  const proof = (over: Partial<MemberProof>): MemberProof => ({
    member: 0,
    key: 'k0',
    state: 'proved',
    targets: [],
    violations: [],
    ...over,
  });

  it('says targets are not enforced when no member that ran declared one', () => {
    expect(formatProof([proof({ state: 'undeclared' }), proof({ state: 'skipped' })])).toEqual([
      'targets: not enforced — no member that ran declares expectFiles',
    ]);
  });

  it('counts proved and unproved members', () => {
    const out = formatProof([
      proof({ state: 'proved', targets: [{ path: 'a.md', state: 'written' }] }),
      proof({ member: 1, key: 'k1', state: 'skipped' }),
    ]);
    expect(out[0]).toBe('targets: 1 proved · 0 unproved');
    expect(out).toHaveLength(1);
  });

  it('names the empty placeholder a member never filled', () => {
    const out = formatProof([
      proof({
        member: 3,
        key: 'heirlooms-and-attunement',
        state: 'unproved',
        targets: [
          { path: 'findings/heirlooms.md', state: 'empty' },
          { path: 'findings/notes.md', state: 'written' },
        ],
      }),
    ]);
    expect(out).toEqual([
      'targets: 0 proved · 1 unproved',
      '  ✗ member 3 (heirlooms-and-attunement) — declared file is empty: findings/heirlooms.md',
    ]);
  });

  it('counts and names a member whose model call failed, even with nothing declared', () => {
    const out = formatProof([
      proof({ state: 'undeclared' }),
      proof({ member: 1, key: 'k1', state: 'failed', reason: 'Timeout after 600000ms waiting for session.idle' }),
    ]);
    expect(out).toEqual([
      'targets: 0 proved · 0 unproved · 1 failed',
      '  ✗ member 1 (k1) — model call failed: Timeout after 600000ms waiting for session.idle',
    ]);
  });

  it('names a declared file the member left byte-identical', () => {
    const out = formatProof([
      proof({
        state: 'unproved',
        targets: [{ path: 'src/a.ts', state: 'unchanged' }],
      }),
    ]);
    expect(out[1]).toBe('  ✗ member 0 (k0) — declared file is unchanged: src/a.ts');
  });

  it('counts and names a member whose file holds open violations', () => {
    const out = formatProof([
      proof({ targets: [{ path: 'src/orders.ts', state: 'written' }] }),
      proof({
        member: 1,
        key: 'cart',
        state: 'violating',
        targets: [{ path: 'src/cart.ts', state: 'written' }],
        violations: [
          { id: 1, filePath: 'src/cart.ts', rule: 'no-console', message: 'm', indirectFix: false },
          { id: 2, filePath: 'src/cart.ts', rule: 'no-console', message: 'm', indirectFix: false },
        ],
      }),
    ]);
    expect(out).toEqual([
      'targets: 1 proved · 0 unproved · 1 with open violations',
      '  ✗ member 1 (cart) — src/cart.ts holds 2 open violation(s): no-console',
    ]);
  });
});

describe('formatLegacyPrune', () => {
  const plan = {
    removes: ['.paw/gateWrapper.ts'],
    emptyDirs: ['.paw/hooks'],
    kept: [{ path: '.paw/hooks/mine.mjs', reason: 'not written by PAW' }],
    droppedKeys: ['runners'],
    config: '{}',
  };

  it('names every removed file and key, and every kept file with its reason', () => {
    expect(formatLegacyPrune(plan, false)).toEqual([
      '  removed .paw/gateWrapper.ts',
      '  removed key "runners" from .paw/config.json',
      '  kept .paw/hooks/mine.mjs — not written by PAW',
    ]);
  });

  it('says would remove on a dry run', () => {
    expect(formatLegacyPrune(plan, true)[0]).toBe('  would remove .paw/gateWrapper.ts');
  });
});

describe('formatProviders', () => {
  it('says none is configured, then the hints', () => {
    expect(formatProviders([], ['add a provider: x'])).toEqual([
      'providers: none configured',
      '  hint: add a provider: x',
    ]);
  });

  it('lists each provider key-free, a broken file with its reason, and a modelless one', () => {
    expect(
      formatProviders(
        [
          { name: 'acme', type: 'openai', baseUrl: 'https://llm.acme.test/v1', model: 'acme-large', keyChars: 7 },
          { name: 'bad', error: 'bad.provider.env needs KEY and BASE_URL' },
          { name: 'bare', type: 'anthropic', baseUrl: 'u', keyChars: 3 },
        ],
        [],
      ),
    ).toEqual([
      'providers: 3 configured',
      '  acme · openai · https://llm.acme.test/v1 · model acme-large · key 7 chars',
      '  bad · does not parse: bad.provider.env needs KEY and BASE_URL',
      '  bare · anthropic · u · no model · key 3 chars',
    ]);
  });
});
