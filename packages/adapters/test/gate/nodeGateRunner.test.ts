/**
 * @fileoverview Test node gate runner against written-out project.
 * `.paw/gates/*.gate.mjs` modules and source files in temp dir. Pins discovery,
 * dynamic load, single-file context (targetFiles / cached readFile / git),
 * clean pass, critical fail with located finding, warning no fail run,
 * skip non-gate module, contain throw, and absent gates dir. Unique temp dir
 * per run.
 *
 * @module @paw/adapters/test/gate/nodeGateRunner
 */

import { execSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNodeGateRunner } from '../../src/index.js';

const NO_BAD = `export const gate = {
  id: 'no-bad', name: 'No BADCODE', port: 'code-quality',
  severity: 'critical', appliesTo: ['.ts'],
  async check(ctx) {
    const findings = [];
    for (const file of await ctx.targetFiles(['.ts'])) {
      (await ctx.readFile(file)).split('\\n').forEach((l, i) => {
        if (l.includes('BADCODE')) findings.push({ file, line: i + 1, rule: 'no-bad', message: 'BADCODE is forbidden' });
      });
    }
    return { gate: 'no-bad', passed: findings.length === 0, severity: 'critical', findings, stats: { filesChecked: 1, findingsCount: findings.length, durationMs: 0 } };
  },
};
`;

const NO_TODO = `export const gate = {
  id: 'no-todo', name: 'No TODO', port: 'code-quality',
  severity: 'warning', appliesTo: ['.ts'],
  async check(ctx) {
    const findings = [];
    for (const file of await ctx.targetFiles(['.ts'])) {
      if ((await ctx.readFile(file)).includes('TODO')) findings.push({ file, rule: 'no-todo', message: 'leftover TODO', severity: 'warning' });
    }
    return { gate: 'no-todo', passed: findings.length === 0, severity: 'warning', findings, stats: { filesChecked: 1, findingsCount: findings.length, durationMs: 0 } };
  },
};
`;

const USES_GIT = `export const gate = {
  id: 'uses-git', name: 'Uses git', port: 'custom',
  severity: 'warning', appliesTo: ['.ts'],
  async check(ctx) {
    ctx.git('--version');
    return { gate: 'uses-git', passed: true, severity: 'warning', findings: [], stats: { filesChecked: 0, findingsCount: 0, durationMs: 0 } };
  },
};
`;

const BOOM = `export const gate = {
  id: 'boom', name: 'Boom', port: 'custom',
  severity: 'critical', appliesTo: ['.ts'],
  async check() { throw new Error('kaboom'); },
};
`;

const NO_EXPORT = `export const notGate = { id: 'nope' };\n`;

const NO_CHECK = `export const gate = { id: 'no-check', appliesTo: [] };\n`;

const MINIMAL = `export const gate = {
  id: 'minimal', name: 'Minimal', port: 'custom', severity: 'warning', appliesTo: ['.ts'],
  async check() { return { gate: 'minimal', passed: true, severity: 'warning' }; },
};
`;

const THROW_STR = `export const gate = {
  id: 'throwstr', name: 'Throws a string', port: 'custom', severity: 'critical', appliesTo: ['.ts'],
  async check() { throw 'plain-string-failure'; },
};
`;

let root: string;

/**
 * Write gate module under project's `.paw/gates`.
 *
 * @param proj - Absolute project root.
 * @param name - Gate file name.
 * @param body - Module source.
 */
function gate(proj: string, name: string, body: string): void {
  const dir = path.join(proj, '.paw', 'gates');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, name), body);
}

/**
 * Write source file under project's `src`.
 *
 * @param proj - Absolute project root.
 * @param name - File name.
 * @param body - File content.
 */
function src(proj: string, name: string, body: string): void {
  const dir = path.join(proj, 'src');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, name), body);
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'paw-gate-'));

  const main = path.join(root, 'main');
  gate(main, 'no-bad.gate.mjs', NO_BAD);
  gate(main, 'no-todo.gate.mjs', NO_TODO);
  gate(main, 'uses-git.gate.mjs', USES_GIT);
  src(main, 'clean.ts', 'export const ok = 1;\n');
  src(main, 'dirty.ts', 'export const bad = 1; // BADCODE and a TODO\n');

  gate(path.join(root, 'boom'), 'boom.gate.mjs', BOOM);

  const invalid = path.join(root, 'invalid');
  gate(invalid, 'no-export.gate.mjs', NO_EXPORT);
  gate(invalid, 'no-check.gate.mjs', NO_CHECK);

  const edge = path.join(root, 'edge');
  gate(edge, 'minimal.gate.mjs', MINIMAL);
  gate(edge, 'throwstr.gate.mjs', THROW_STR);

  mkdirSync(path.join(root, 'empty'), { recursive: true });
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('createNodeGateRunner ignores', () => {
  const SCANS_ALL = `export const gate = {
  id: 'secrets', name: 'Secrets', port: 'custom', severity: 'critical', appliesTo: ['.ts'],
  async check() {
    const findings = ['src/gen/deep/a.ts', 'src/b.ts', 'src/gone.ts'].map((file) => ({ file, line: 2, rule: 'leak', message: 'm' }));
    return { gate: 'secrets', passed: false, severity: 'critical', findings };
  },
};
`;

  /**
   * Ordinary gate with the same findings as the secrets gate.
   */
  const ORDINARY = SCANS_ALL.replaceAll("'secrets'", "'ordinary'");

  /**
   * Write a project whose gates report three files whatever they are given.
   *
   * @param name - Project directory name.
   * @param body - Text of `src/b.ts`.
   */
  const project = (name: string, body: string): string => {
    const proj = path.join(root, name);
    gate(proj, 'a-no-bad.gate.mjs', NO_BAD);
    gate(proj, 'b-ordinary.gate.mjs', ORDINARY);
    gate(proj, 'c-secrets.gate.mjs', SCANS_ALL);
    src(proj, 'b.ts', body);
    mkdirSync(path.join(proj, 'src', 'gen', 'deep'), { recursive: true });
    writeFileSync(path.join(proj, 'src', 'gen', 'deep', 'a.ts'), 'BADCODE');
    writeFileSync(path.join(proj, '.pawignore'), '# generated\nsrc/gen/*\n');
    return proj;
  };

  /**
   * Files the gates report for both source files of a project.
   *
   * @param proj - Absolute project root.
   */
  const reported = async (proj: string): Promise<string[]> => {
    const report = await createNodeGateRunner(proj).runForFiles(['src/gen/deep/a.ts', 'src/b.ts']);
    expect(report.changedFiles).toEqual(['src/gen/deep/a.ts', 'src/b.ts']);
    return report.gates.flatMap((g) => g.findings.map((f) => `${g.gate}:${f.file}`));
  };

  it('drops ignored files for every gate but the secrets gate', async () => {
    expect(await reported(project('ign-file', '\nBADCODE'))).toEqual([
      'no-bad:src/b.ts',
      'ordinary:src/b.ts',
      'ordinary:src/gone.ts',
      'secrets:src/gen/deep/a.ts',
      'secrets:src/b.ts',
      'secrets:src/gone.ts',
    ]);
  });

  it('runs only the secrets gate when every file is ignored', async () => {
    const proj = project('ign-only', 'ok');
    const report = await createNodeGateRunner(proj).runForFiles(['src/gen/deep/a.ts']);
    expect(report.gates.map((g) => [g.gate, g.passed, g.stats.filesChecked])).toEqual([
      ['no-bad', true, 0],
      ['ordinary', true, 0],
      ['secrets', false, 0],
    ]);
  });

  it('gives the secrets gate tracked .paw files, and no file git ignores', async () => {
    const proj = path.join(root, 'secrets-scope');
    mkdirSync(path.join(proj, '.paw'), { recursive: true });
    gate(proj, 'secrets.gate.mjs', NO_BAD.replaceAll("'no-bad'", "'secrets'"));
    writeFileSync(path.join(proj, '.gitignore'), 'out/\n');
    writeFileSync(path.join(proj, '.paw', 'tracked.ts'), 'BADCODE');
    mkdirSync(path.join(proj, 'out'));
    writeFileSync(path.join(proj, 'out', 'built.ts'), 'BADCODE');
    execSync('git init -q && git add -A', { cwd: proj });
    const report = await createNodeGateRunner(proj).runForFiles(['.paw/tracked.ts', 'out/built.ts']);
    expect(report.gates[0].findings.map((f) => f.file)).toEqual(['.paw/tracked.ts']);
  });

  it('applies a directive to its own gate only', async () => {
    const proj = project('ign-gate', '/* paw:gate:secrets:leak ignore-nextline */\nBADCODE');
    expect(await reported(proj)).toEqual([
      'no-bad:src/b.ts',
      'ordinary:src/b.ts',
      'ordinary:src/gone.ts',
      'secrets:src/gen/deep/a.ts',
      'secrets:src/gone.ts',
    ]);
  });

  it('silences every gate with the wildcard, a secrets gate included', async () => {
    const proj = project('ign-all', '/* paw:gate:* ignore */\nBADCODE');
    expect(await reported(proj)).toEqual([
      'ordinary:src/gone.ts',
      'secrets:src/gen/deep/a.ts',
      'secrets:src/gone.ts',
    ]);
  });
});

describe('createNodeGateRunner declarations', () => {
  /**
   * Gate that reports every path it gets, the paths it may read, and whether the run covers the index.
   *
   * @param id - Gate id.
   * @param declared - Extra declaration source.
   */
  const echo = (id: string, declared = ''): string => `export const gate = {
  id: '${id}', name: 'Echo', port: 'custom', severity: 'critical', appliesTo: ['.ts'], ${declared}
  async check(ctx) {
    const readable = await ctx.targetFiles(['.ts']);
    const findings = [...ctx.changedFiles].map((file) => ({ file, rule: 'seen', message: [readable.includes(file) ? 'readable' : 'gone', ctx.staged ? 'staged' : 'edited'].join(' ') }));
    return { gate: '${id}', passed: false, severity: 'critical', findings };
  },
};
`;

  /**
   * Write a git project with one ignored source, one plain source, and the given gates.
   *
   * @param name - Project directory name.
   * @param gates - Gate source by id.
   */
  const project = (name: string, gates: Record<string, string>): string => {
    const proj = path.join(root, name);
    for (const [id, body] of Object.entries(gates)) {
      gate(proj, `${id}.gate.mjs`, body);
    }
    src(proj, 'plain.ts', 'ok');
    src(proj, 'ignored.ts', '/* paw:gate:* ignore */');
    writeFileSync(path.join(proj, '.pawignore'), 'ignored.ts\ngone\n');
    writeFileSync(path.join(proj, '.gitignore'), 'gone/\nout/\n');
    execSync('git init -q && git add -A', { cwd: proj });
    return proj;
  };

  /**
   * Findings of a run as `gate file message`.
   *
   * @param proj - Absolute project root.
   * @param files - Changed paths.
   * @param deleted - Paths the index deletes; omit for a run outside a commit.
   */
  const run = async (proj: string, files: string[], deleted?: string[]): Promise<string[]> => {
    const report = await createNodeGateRunner(proj).runForFiles(
      files,
      deleted && { deleted, approved: new Set() },
    );
    return report.gates.flatMap((g) => g.findings.map((f) => `${g.gate} ${f.file} ${f.message}`));
  };

  it('gives a gate with everyFile the files .pawignore covers, and none git ignores', async () => {
    const proj = project('decl-every', { all: echo('all', 'everyFile: true, noDirectives: true,'), some: echo('some') });
    expect(await run(proj, ['src/plain.ts', 'src/ignored.ts', 'out/built.ts'])).toEqual([
      'all src/plain.ts readable edited',
      'all src/ignored.ts readable edited',
      'some src/plain.ts readable edited',
      'some out/built.ts gone edited',
    ]);
  });

  it('keeps the scope of a secrets gate that declares nothing or everyFile: false', async () => {
    for (const declared of ['', 'everyFile: false,']) {
      const proj = project(`decl-secrets-${declared.length}`, { secrets: echo('secrets', declared) });
      writeFileSync(path.join(proj, 'src', 'ignored.ts'), 'ok');
      expect(await run(proj, ['src/ignored.ts'], ['gone/a.ts'])).toEqual(['secrets src/ignored.ts readable staged']);
    }
  });

  it('drops a directive only for the gate that refuses directives', async () => {
    const proj = project('decl-directive', { firm: echo('firm', 'everyFile: true, noDirectives: true,'), soft: echo('soft', 'everyFile: true,') });
    expect(await run(proj, ['src/ignored.ts'])).toEqual(['firm src/ignored.ts readable edited']);
  });

  it('passes an approved gate that can be approved, and only in a commit run', async () => {
    const firm = 'noDirectives: true, approvable: true,';
    const proj = project('decl-approved', {
      a: echo('a', firm),
      b: echo('b', firm),
      c: echo('c'),
      secrets: echo('secrets', firm),
    });
    const runner = createNodeGateRunner(proj);
    const states = async (commit?: Parameters<typeof runner.runForFiles>[1]): Promise<unknown[]> =>
      (await runner.runForFiles(['src/plain.ts'], commit)).gates.map((g) => [g.gate, g.passed, g.approvable]);
    expect(await states({ deleted: [], approved: new Set(['a', 'c', 'secrets']) })).toEqual([
      ['a', true, true],
      ['b', false, true],
      ['c', false, undefined],
      ['secrets', false, undefined],
    ]);
    expect((await states()).map((row) => (row as unknown[])[2])).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('gives staged deletions only to a gate that asks, whatever git ignores now', async () => {
    const proj = project('decl-deleted', {
      a: echo('a', 'deletions: true, everyFile: true,'),
      b: echo('b', 'deletions: true,'),
      c: echo('c'),
      d: echo('d', 'everyFile: true,'),
    });
    expect(await run(proj, [], ['gone/x.ts', 'src/plain.ts'])).toEqual([
      'a gone/x.ts gone staged',
      'a src/plain.ts gone staged',
      'b src/plain.ts gone staged',
    ]);
  });
});

describe('createNodeGateRunner', () => {
  it('passes a clean file across every gate', async () => {
    const report = await createNodeGateRunner(path.join(root, 'main')).runForFiles(['src/clean.ts']);
    expect(report.overall).toBe('PASS');
    expect(report.summary.hasCritical).toBe(false);
    expect(report.summary.totalGates).toBe(3);
  });

  it('fails on BADCODE with a located critical finding, TODO only warns', async () => {
    const report = await createNodeGateRunner(path.join(root, 'main')).runForFiles(['src/dirty.ts']);
    expect(report.overall).toBe('FAIL');
    expect(report.summary.hasCritical).toBe(true);
    const bad = report.gates.find((g) => g.gate === 'no-bad');
    expect(bad?.findings[0]).toMatchObject({ file: 'src/dirty.ts', line: 1, rule: 'no-bad' });
    const todo = report.gates.find((g) => g.gate === 'no-todo');
    expect(todo).toMatchObject({ passed: false, severity: 'warning' });
  });

  it('fails on a warning when the config blocks on warnings, and rejects a refused threshold', async () => {
    const proj = path.join(root, 'main');
    const config = path.join(proj, '.paw', 'config.json');
    writeFileSync(path.join(proj, 'src', 'todo.ts'), '// TODO later\n');
    const runner = createNodeGateRunner(proj);
    expect(await runner.runForFiles(['src/todo.ts'])).toMatchObject({ overall: 'PASS' });
    writeFileSync(config, '{"blockOn":"warning"}');
    expect(await runner.runForFiles(['src/todo.ts'])).toMatchObject({
      overall: 'FAIL',
      summary: { hasCritical: false },
    });
    writeFileSync(config, '{"blockOn":1}');
    await expect(runner.runForFiles(['src/todo.ts'])).rejects.toThrow(
      'blockOn must be "critical" or "warning" in .paw/config.json',
    );
    rmSync(config);
  });

  it('skips a changed file that no longer exists instead of erroring on it', async () => {
    const report = await createNodeGateRunner(path.join(root, 'main')).runForFiles(['src/deleted.ts']);
    expect(report.overall).toBe('PASS');
    expect(report.summary.hasCritical).toBe(false);
    const errored = report.gates.some((g) => g.findings.some((f) => f.rule === 'gate-error'));
    expect(errored).toBe(false);
  });

  it('contains a throwing gate as a critical gate-error finding', async () => {
    const report = await createNodeGateRunner(path.join(root, 'boom')).runForFiles(['src/x.ts']);
    expect(report.overall).toBe('FAIL');
    expect(report.gates[0].findings[0]).toMatchObject({ rule: 'gate-error', message: 'kaboom' });
  });

  it('skips modules with no gate export and gates with no check', async () => {
    const report = await createNodeGateRunner(path.join(root, 'invalid')).runForFiles(['src/x.ts']);
    expect(report.summary.totalGates).toBe(0);
    expect(report.overall).toBe('PASS');
  });

  it('tolerates a result without findings or stats, and a non-Error throw', async () => {
    const report = await createNodeGateRunner(path.join(root, 'edge')).runForFiles(['src/x.ts']);
    const minimal = report.gates.find((g) => g.gate === 'minimal');
    expect(minimal).toMatchObject({ passed: true, findings: [] });
    expect(minimal?.stats.filesChecked).toBe(0);
    const thrown = report.gates.find((g) => g.gate === 'throwstr');
    expect(thrown?.findings[0]).toMatchObject({ rule: 'gate-error', message: 'plain-string-failure' });
  });

  it('returns an empty pass when there is no gates directory', async () => {
    const report = await createNodeGateRunner(path.join(root, 'empty')).runForFiles(['src/x.ts']);
    expect(report.gates).toHaveLength(0);
    expect(report.overall).toBe('PASS');
  });

  it('is bound to a git-capable root', () => {
    expect(execSync('git --version', { encoding: 'utf-8' })).toContain('git version');
  });
});
