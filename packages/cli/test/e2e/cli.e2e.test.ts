/**
 * @fileoverview E2E test for `doctor` and `swarm` command. Spawn `main.ts` as
 * real process on fixture files — config doctor validates and `.swarm.mjs`
 * plan router import dynamic — then check printed report and exit code. E2E
 * tier from CONSTRAINTS.md Constraint 1, cover process shell, file loaders,
 * dynamic import in `main.ts`. Fail-loud assert: unknown command and plan-less
 * module both exit non-zero.
 *
 * @module @paw/cli/test/e2e/cli
 */

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNodeCommitApprovals } from '@paw/adapters';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = join(HERE, '..', '..');
const TSX = join(PKG, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const MAIN = join(PKG, 'src', 'infrastructure', 'main.ts');
const FIX = join(HERE, '..', 'fixtures');

/**
 * Run CLI as child process in `cwd` with given argv, resolve with stdout,
 * stderr, exit code.
 *
 * @param cwd - Directory to run in.
 * @param args - The argv after the script path.
 */
function runCliIn(
  cwd: string,
  ...args: string[]
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [TSX, MAIN, ...args], { cwd }, (err, stdout, stderr) => {
      const code = err && typeof err.code === 'number' ? err.code : 0;
      resolve({ stdout, stderr, code });
    });
  });
}

/**
 * Run CLI as child process in `cwd`, writing `input` to its stdin and closing
 * it; resolve with stdout, stderr, exit code.
 *
 * @param cwd - Directory to run in.
 * @param input - Text written to stdin.
 * @param args - The argv after the script path.
 */
function runCliWithInput(
  cwd: string,
  input: string,
  ...args: string[]
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [TSX, MAIN, ...args], { cwd }, (err, stdout, stderr) => {
      const code = err && typeof err.code === 'number' ? err.code : 0;
      resolve({ stdout, stderr, code });
    });
    child.stdin?.end(input);
  });
}

/**
 * Run CLI as child process with given argv, resolve with stdout, stderr, exit
 * code.
 *
 * @param args - The argv after the script path.
 */
function runCli(
  ...args: string[]
): Promise<{ stdout: string; stderr: string; code: number }> {
  return runCliIn(PKG, ...args);
}

/**
 * Run git with a throwaway identity.
 *
 * @param cwd - Directory to run in.
 * @param args - Git arguments.
 */
function git(cwd: string, ...args: string[]): string {
  return gitWith(process.env, cwd, ...args);
}

/**
 * Run git with a throwaway identity and the given environment.
 *
 * @param env - Environment for git and the hooks it runs.
 * @param cwd - Directory to run in.
 * @param args - Git arguments.
 */
function gitWith(env: NodeJS.ProcessEnv, cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=paw', '-c', 'user.email=paw@example.invalid', ...args], {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Environment whose PATH starts with a directory holding a `paw` shell shim
 * that runs this CLI, so a git hook's `exec paw` reaches the source under test.
 */
function envWithPawShim(): NodeJS.ProcessEnv {
  const bin = mkdtempSync(join(tmpdir(), 'paw-shim-'));
  const slash = (p: string): string => p.replace(/\\/g, '/');
  writeFileSync(
    join(bin, 'paw'),
    `#!/bin/sh\nexec "${slash(process.execPath)}" "${slash(TSX)}" "${slash(MAIN)}" "$@"\n`,
    { mode: 0o755 },
  );
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  return { ...process.env, [key]: `${bin}${delimiter}${process.env[key] ?? ''}` };
}

/**
 * Temporary repository holding `.paw/config.json` with the given bindings.
 *
 * @param config - Config document to write.
 */
function repoWithConfig(config: unknown): string {
  const root = mkdtempSync(join(tmpdir(), 'paw-e2e-'));
  mkdirSync(join(root, '.paw'), { recursive: true });
  writeFileSync(join(root, '.paw', 'config.json'), JSON.stringify(config), 'utf8');
  return root;
}

describe('cli help (e2e)', () => {
  it('prints the command list for bare paw and for help, exit 0', async () => {
    for (const argv of [[], ['help'], ['--help']] as string[][]) {
      const { stdout, code } = await runCli(...argv);
      expect(code).toBe(0);
      expect(stdout).toContain('usage: paw <command> [args]');
      expect(stdout).toContain('swarm doctor|show|run');
    }
  });

  it('tells doctor callers the config argument it needs, exit 1', async () => {
    const { stderr, code } = await runCli('doctor');
    expect(code).toBe(1);
    expect(stderr).toContain('paw doctor <config.json>');
  });
});

describe('cli doctor (e2e)', () => {
  it('reports a ready install, exit 0', async () => {
    const { stdout, code } = await runCli('doctor', join(FIX, 'ready.config.json'));
    expect(code).toBe(0);
    expect(stdout).toContain('doctor: ready');
    expect(stdout).toContain('role edit.apply → ds-flash');
  });

  it('reports an unready install and exits 1', async () => {
    const { stdout, code } = await runCli('doctor', join(FIX, 'broken.config.json'));
    expect(code).toBe(1);
    expect(stdout).toContain('doctor: NOT READY');
    expect(stdout).toContain('config.connector');
    expect(stdout).toContain('config.roles.review.judge');
    expect(stdout).toContain('paw config unbind review.judge');
  });
});

describe('cli swarm (e2e)', () => {
  const plan = () => join(FIX, 'demo.swarm.mjs');

  it('validates a clean plan, exit 0', async () => {
    const { stdout, code } = await runCli('swarm', 'doctor', plan());
    expect(code).toBe(0);
    expect(stdout).toContain('plan demo: ok');
    expect(stdout).toContain('✓ file-conflict');
  });

  it('says the role binding went unchecked without --live, rather than passing it silently', async () => {
    const { stdout, code } = await runCli('swarm', 'doctor', plan());
    expect(code).toBe(0);
    expect(stdout).toContain('role-binding — edit.apply — not checked; pass --live');
  });

  it('renders one member brief', async () => {
    const { stdout, code } = await runCli('swarm', 'show', plan(), '1');
    expect(code).toBe(0);
    expect(stdout).toContain('── demo · member 1 ──');
    expect(stdout).toContain('Edit docs/two.mdx.');
  });

  it('shows the attached context in the dry-run, exactly as dispatch would send it', async () => {
    const { stdout, code } = await runCli(
      'swarm',
      'show',
      plan(),
      '1',
      '--context',
      'test/fixtures/context.md',
    );
    expect(code).toBe(0);
    expect(stdout).toContain('Edit docs/two.mdx.');
    expect(stdout).toContain('## Attached context');
    expect(stdout).toContain('### test/fixtures/context.md');
    expect(stdout).toContain('house style: be terse');
  });

  it('attaches files to a real run and says how many', async () => {
    const { stdout, code } = await runCli(
      'swarm',
      'run',
      plan(),
      '--context',
      'test/fixtures/context.md',
    );
    expect(code).toBe(0);
    expect(stdout).toContain('attaching 1 file(s) to every brief: test/fixtures/context.md');
    expect(stdout).toContain('herd: 2 done');
  });

  it('expands a --context glob and refuses one that matches nothing', async () => {
    const hit = await runCli('swarm', 'show', plan(), '0', '--context=test/fixtures/*.md');
    expect(hit.code).toBe(0);
    expect(hit.stdout).toContain('### test/fixtures/context.md');

    const miss = await runCli('swarm', 'run', plan(), '--context=test/fixtures/*.zzz');
    expect(miss.code).toBe(1);
    expect(miss.stderr).toContain('--context pattern matched no files');
  });

  it('releases the herd with a fake model, exit 0', async () => {
    const { stdout, code } = await runCli('swarm', 'run', plan());
    expect(code).toBe(0);
    expect(stdout).toContain('herd: 2 done · 0 skipped');
    expect(stdout).toContain('✓ member 0 (docs/one.mdx)');
  });

  it('proves every declared target actually landed, not just that members settled', async () => {
    const { stdout, code } = await runCli('swarm', 'run', plan());
    expect(code).toBe(0);
    expect(stdout).toContain('targets: 2 proved · 0 unproved');
  });

  it('calls targets unenforced when the plan declares none, rather than reporting a clean run', async () => {
    const { stdout, code } = await runCli(
      'swarm',
      'run',
      join(FIX, 'undeclared.plan.mjs'),
    );
    expect(code).toBe(0);
    expect(stdout).toContain('herd: 2 done · 0 skipped');
    expect(stdout).toContain('targets: not enforced — no member that ran declares expectFiles');
  });

  it('rejects an unknown swarm subcommand, exit 1', async () => {
    const { stderr, code } = await runCli('swarm', 'stampede', plan());
    expect(code).toBe(1);
    expect(stderr).toContain('unknown swarm subcommand "stampede"');
  });
});

describe('cli routing (e2e)', () => {
  it('rejects an unknown command, exit 1, pointing at help', async () => {
    const { stderr, code } = await runCli('gallop');
    expect(code).toBe(1);
    expect(stderr).toContain('unknown command "gallop"');
    expect(stderr).toContain('paw help');
  });

  it('fails loud when a module exports no plan, exit 1', async () => {
    const { stderr, code } = await runCli('swarm', 'doctor', join(FIX, 'not-a-plan.mjs'));
    expect(code).toBe(1);
    expect(stderr).toContain('does not export a swarm plan');
  });

  it('fails a broken hook open: do-nothing output, exit 0, the reason on stderr', async () => {
    const { stdout, stderr, code } = await runCli('hook');
    expect(code).toBe(0);
    expect(stdout).toBe(JSON.stringify({ continue: true }));
    expect(stderr).toContain('paw hook needs a host and event');
    expect(stderr).toContain('allowed without enforcement');
  });
});

describe('cli config show (e2e)', () => {
  const CHEAP = {
    contextTokens: 128_000,
    maxOutputTokens: 8_192,
    tools: true,
    structuredOutput: true,
    reasoning: true,
    vision: false,
    costClass: 'cheap',
  };
  const SMALL = { ...CHEAP, maxOutputTokens: 4_096 };

  /**
   * Config binding `review.graze` to `deepseek-chat` and `edit.apply` to
   * whichever model the case is about.
   *
   * @param edit - Model id to bind `edit.apply` to.
   * @param models - Declared models.
   */
  const configFor = (edit: string, models: Record<string, unknown>): unknown => ({
    models,
    roles: { 'edit.apply': edit, 'review.graze': 'deepseek-chat' },
  });

  it('marks every satisfied binding and exits 0', async () => {
    const root = repoWithConfig(configFor('deepseek-chat', { 'deepseek-chat': CHEAP }));
    const { stdout, code } = await runCliIn(root, 'config', 'show');
    expect(code).toBe(0);
    expect(stdout).toContain('✓ role edit.apply → deepseek-chat');
    expect(stdout).toContain('✓ role review.graze → deepseek-chat');
    expect(stdout).not.toContain('review.judge');
    expect(stdout).not.toContain('cannot run');
  });

  it('refuses a binding whose model the config does not declare', async () => {
    const root = repoWithConfig(configFor('ghost', { 'deepseek-chat': CHEAP }));
    const { stdout, code } = await runCliIn(root, 'config', 'show');
    expect(code).toBe(1);
    expect(stdout).toContain('✗ role edit.apply → ghost — model "ghost" is not declared');
    expect(stdout).toContain('1 required role(s) cannot run: edit.apply');
  });

  it('refuses a declared model whose output ceiling falls short of the role', async () => {
    const root = repoWithConfig(
      configFor('small', { 'deepseek-chat': CHEAP, small: SMALL }),
    );
    const { stdout, code } = await runCliIn(root, 'config', 'show');
    expect(code).toBe(1);
    expect(stdout).toContain('✗ role edit.apply → small — max output 4096 < required 8192');
  });
});

describe('cli config model remove (e2e)', () => {
  const CAPS = {
    contextTokens: 128_000,
    maxOutputTokens: 8_192,
    tools: true,
    structuredOutput: true,
    reasoning: false,
    vision: false,
    costClass: 'cheap',
  };

  it('refuses a bound model, then removes it once unbound', async () => {
    const root = repoWithConfig({
      models: { 'deepseek-chat': CAPS, spare: CAPS },
      roles: { 'edit.apply': 'deepseek-chat' },
    });
    const bound = await runCliIn(root, 'config', 'model', 'remove', 'deepseek-chat');
    expect(bound.code).toBe(1);
    expect(bound.stdout).toContain(
      'model "deepseek-chat" is bound to edit.apply; unbind with paw config unbind edit.apply',
    );

    const spare = await runCliIn(root, 'config', 'model', 'remove', 'spare');
    expect(spare.code).toBe(0);
    expect(spare.stdout).toContain('removed model spare');
    const shown = await runCliIn(root, 'config', 'show');
    expect(shown.stdout).toContain('models: deepseek-chat');

    const ghost = await runCliIn(root, 'config', 'model', 'remove', 'spare');
    expect(ghost.code).toBe(1);
    expect(ghost.stdout).toContain('model "spare" is not declared');
  });

  it('fails loud without a model id', async () => {
    const root = repoWithConfig({ models: { spare: CAPS } });
    const { code, stderr } = await runCliIn(root, 'config', 'model', 'remove');
    expect(code).toBe(1);
    expect(stderr).toContain('usage: paw config model remove <id>');
  });
});

describe('cli sync (e2e)', () => {
  /** Consumer git repository holding pre-5.0 leftovers beside its own files. */
  const legacyRepo = (): string => {
    const root = repoWithConfig({ runners: { '.gate.ts': 'tsx' }, surface: 'all' });
    git(root, 'init', '-q');
    mkdirSync(join(root, '.paw', 'hooks', '_lib'), { recursive: true });
    mkdirSync(join(root, '.paw', 'gates'));
    for (const file of [
      'gateWrapper.ts',
      'healthCheckTypes.ts',
      'gates/mine.gate.ts',
      'hooks/preToolUse.mjs',
      'hooks/_lib/chunk-2HYCHHHY.mjs',
    ]) {
      writeFileSync(join(root, '.paw', file), 'x', 'utf8');
    }
    return root;
  };

  it('removes pre-5.0 leftovers, keeps gates and their tracked types, and then finds nothing', async () => {
    const root = legacyRepo();
    const first = await runCliIn(root, 'sync');
    expect(first.code).toBe(0);
    expect(first.stdout).toContain('  removed .paw/gateWrapper.ts');
    expect(first.stdout).toContain('  removed key "runners" from .paw/config.json');
    expect(existsSync(join(root, '.paw', 'hooks'))).toBe(false);
    expect(existsSync(join(root, '.paw', 'gateWrapper.ts'))).toBe(false);
    expect(existsSync(join(root, '.paw', 'gates', 'mine.gate.ts'))).toBe(true);
    const config = JSON.parse(readFileSync(join(root, '.paw', 'config.json'), 'utf8'));
    expect(config).toMatchObject({ surface: 'all', gatesDir: '.paw/gates' });
    expect(config).not.toHaveProperty('runners');
    expect(git(root, 'status', '--porcelain', '-uall')).toContain('.paw/healthCheckTypes.ts');

    const second = await runCliIn(root, 'sync');
    expect(second.code).toBe(0);
    expect(second.stdout).not.toContain('prune:');
  }, 60000);

  it('changes nothing in the tracked files of a fresh CRLF checkout', async () => {
    const root = mkdtempSync(join(tmpdir(), 'paw-sync-'));
    git(root, 'init', '-q');
    expect((await runCliIn(root, 'init')).code).toBe(0);
    const files = ['config.json', '.gitignore'].map((name) => join(root, '.paw', name));
    const config = readFileSync(files[0], 'utf8').replace('  "models"', '  "escalateViolations": true,\n  "models"');
    writeFileSync(files[0], config, 'utf8');
    for (const file of files) {
      writeFileSync(file, readFileSync(file, 'utf8').replaceAll('\n', '\r\n'), 'utf8');
    }
    const before = files.map((file) => readFileSync(file, 'utf8'));
    expect((await runCliIn(root, 'sync')).code).toBe(0);
    expect(files.map((file) => readFileSync(file, 'utf8'))).toEqual(before);
  }, 60000);

  it('removes nothing on --dry-run', async () => {
    const root = legacyRepo();
    const { stdout, code } = await runCliIn(root, 'sync', '--dry-run');
    expect(code).toBe(0);
    expect(stdout).toContain('  would remove .paw/hooks/preToolUse.mjs');
    expect(existsSync(join(root, '.paw', 'hooks', 'preToolUse.mjs'))).toBe(true);
    expect(readFileSync(join(root, '.paw', 'config.json'), 'utf8')).toContain('runners');
  }, 60000);
});

describe('cli modules install (e2e)', () => {
  /** Local git repo standing in for the paw-agile remote, shipping one skill on `main`. */
  const moduleSource = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'paw-module-src-'));
    git(dir, 'init', '-q', '-b', 'main');
    writeFileSync(join(dir, 'package.json'), '{"name":"@paw/agile"}', 'utf8');
    mkdirSync(join(dir, 'skills', 'paw-tasks'), { recursive: true });
    writeFileSync(join(dir, 'skills', 'paw-tasks', 'SKILL.md'), '---\nname: paw-tasks\n---\nread tasks\n', 'utf8');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'module');
    return dir;
  };

  /** Consumer repository: a git repo holding a PAW config. */
  const consumer = (): string => {
    const root = repoWithConfig({});
    git(root, 'init', '-q');
    return root;
  };

  it('places the module skill in .claude/skills, keeps it out of git, and removes it on uninstall', async () => {
    const src = moduleSource();
    const root = consumer();
    const skill = join(root, '.claude', 'skills', 'paw-tasks');

    const installed = await runCli('modules', 'install', 'paw-agile', `--from=${src}`, `--root=${root}`);
    expect(installed.code).toBe(0);
    expect(installed.stdout).toContain('modules: skill paw-tasks → .claude/skills/paw-tasks');
    expect(readFileSync(join(skill, 'SKILL.md'), 'utf8')).toContain('read tasks');
    expect(readFileSync(join(skill, '.paw-module'), 'utf8').trim()).toBe('paw-agile');
    expect(readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8')).toContain('/.claude/skills/paw-tasks/');
    expect(git(root, 'status', '--porcelain')).not.toContain('.claude');

    const removed = await runCli('modules', 'uninstall', 'paw-agile', `--root=${root}`);
    expect(removed.code).toBe(0);
    expect(removed.stdout).toContain('modules: removed skill .claude/skills/paw-tasks');
    expect(existsSync(skill)).toBe(false);
    expect(readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8')).not.toContain('/.claude/skills/paw-tasks/');
  }, 60000);

  it('leaves a skill folder PAW did not place untouched, and says why', async () => {
    const src = moduleSource();
    const root = consumer();
    const skill = join(root, '.claude', 'skills', 'paw-tasks');
    mkdirSync(skill, { recursive: true });
    writeFileSync(join(skill, 'SKILL.md'), 'mine', 'utf8');

    const installed = await runCli('modules', 'install', 'paw-agile', `--from=${src}`, `--root=${root}`);
    expect(installed.code).toBe(0);
    expect(installed.stdout).toContain(
      'modules: skill paw-tasks not placed — .claude/skills/paw-tasks already exists and PAW did not place it',
    );
    expect(readFileSync(join(skill, 'SKILL.md'), 'utf8')).toBe('mine');
  }, 60000);
});

describe('cli tasks sync (e2e)', () => {
  const PACKAGES = join(PKG, '..');

  /**
   * Serve one work package collection page on loopback until closed.
   *
   * @param body - Collection JSON.
   */
  const serve = (body: unknown): Promise<{ origin: string; close: () => void }> =>
    new Promise((resolve) => {
      const server = createServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/hal+json' });
        res.end(JSON.stringify(body));
      });
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        resolve({ origin: `http://127.0.0.1:${port}`, close: () => server.close() });
      });
    });

  it('says how to enable a backend when none is, exit 1', async () => {
    const root = repoWithConfig({ modules: ['paw-agile'] });
    const { stdout, code } = await runCli('tasks', 'sync', `--root=${root}`);
    expect(code).toBe(1);
    expect(stdout).toContain('tasks sync: no backend connector is enabled');
  });

  it('pulls through the installed module into .paw/tasks.json, which paw tasks then renders', async () => {
    const root = repoWithConfig({ modules: ['paw-agile', 'paw-openproject'], connectors: ['openproject'] });
    mkdirSync(join(root, '.paw', 'modules'), { recursive: true });
    symlinkSync(join(PACKAGES, 'agile'), join(root, '.paw', 'modules', 'paw-agile'), 'junction');
    symlinkSync(join(PACKAGES, 'openproject'), join(root, '.paw', 'modules', 'paw-openproject'), 'junction');
    const element = (id: number, subject: string, parent: number | null, storyPoints: number | null) => ({
      id,
      subject,
      updatedAt: '2026-10-28T15:00:00.000Z',
      storyPoints,
      _links: { parent: { href: parent === null ? null : `/api/v3/work_packages/${parent}` } },
    });
    const server = await serve({
      total: 2,
      _embedded: { elements: [element(1, 'Checkout epic', null, null), element(2, 'Pay with card', 1, 5)] },
    });
    try {
      writeFileSync(
        join(root, '.paw', 'openproject.backend.env'),
        `BASE_URL=${server.origin}\nKEY=test-key\nPROJECT=demo\n`,
        'utf8',
      );
      const synced = await runCli('tasks', 'sync', `--root=${root}`);
      expect(synced.stdout).toContain('tasks sync: openproject full, 2 pulled, 0 removed');
      expect(synced.code).toBe(0);
      expect(JSON.parse(readFileSync(join(root, '.paw', 'openproject.sync.json'), 'utf8'))).toMatchObject({
        cursor: '2026-10-28T15:00:00.000Z',
      });
      const listed = await runCli('tasks', `--root=${root}`);
      expect(listed.code).toBe(0);
      expect(listed.stdout).toContain('tasks: 2 in the graph');
      expect(listed.stdout).toMatch(/backend openproject · synced \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC · full · 2 pulled, 0 removed/);
      const detail = await runCli('tasks', 'op-2', `--root=${root}`);
      expect(detail.stdout).toContain(`  link      ${server.origin}/work_packages/2`);
      expect(listed.stdout).toMatch(/op-1 {2}Checkout epic {2}↑ — {2}↓ op-2 {2}5/);
    } finally {
      server.close();
    }
  }, 60000);
});

/**
 * Gate module reporting every `.ts` file that contains BADCODE.
 */
const NO_BAD = `export const gate = {
  id: 'no-bad', name: 'No BADCODE', port: 'code-quality', severity: 'critical', appliesTo: ['.ts'],
  async check(ctx) {
    const findings = [];
    for (const file of await ctx.targetFiles(['.ts'])) {
      if ((await ctx.readFile(file)).includes('BADCODE')) findings.push({ file, rule: 'no-bad', message: 'BADCODE forbidden' });
    }
    return { gate: 'no-bad', passed: findings.length === 0, severity: 'critical', findings, stats: { filesChecked: 1, findingsCount: findings.length, durationMs: 0 } };
  },
};
`;

describe('cli gates (e2e)', () => {
  it.each([{ argv: ['gates'] }, { argv: ['gates', '--staged'] }])('skips ignored files and directives, and fails on the rest: $argv', async ({ argv }) => {
    const root = repoWithConfig({});
    const write = (file: string, text: string): void => {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), text, 'utf8');
    };
    git(root, 'init', '-q');
    write('.paw/gates/no-bad.gate.mjs', NO_BAD);
    write('.pawignore', 'gen/*\n');
    write('gen/deep/ignored.ts', 'BADCODE\n');
    write('src/directive.ts', '/* paw:gate:no-bad:no-bad ignore */\nBADCODE\n');
    git(root, 'add', '-A');
    const clean = await runCliIn(root, ...argv);
    expect(clean.code).toBe(0);

    write('src/real.ts', 'BADCODE\n');
    git(root, 'add', '-A');
    const failed = await runCliIn(root, ...argv);
    expect(failed.code).toBe(1);
    expect(failed.stdout).toContain('src/real.ts');
    expect(failed.stdout).not.toMatch(/ignored\.ts|directive\.ts/);
  }, 60000);

  it('passes staged deletions and names outside ASCII on to the gates', async () => {
    const root = repoWithConfig({});
    git(root, 'init', '-q');
    mkdirSync(join(root, '.paw', 'gates'));
    writeFileSync(join(root, '.paw', 'gates', 'no-bad.gate.mjs'), NO_BAD, 'utf8');
    const listing = `export const gate = {
  id: 'listing', name: 'Listing', port: 'custom', severity: 'critical', appliesTo: ['.ts'], deletions: true,
  async check({ changedFiles }) {
    return { gate: 'listing', severity: 'critical', findings: [...changedFiles].map((file) => ({ file, rule: 'seen', message: 'm' })) };
  },
};
`;
    for (const name of ['kept', 'old', 'gone']) {
      writeFileSync(join(root, `${name}.ts`), `export const ${name} = 1;\nBADCODE\n`, 'utf8');
    }
    git(root, 'add', '-A');
    git(root, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-qm', 'base');
    git(root, 'rm', '-q', '--cached', 'gone.ts');
    expect((await runCliIn(root, 'gates', '--staged')).code).toBe(0);

    git(root, 'mv', 'old.ts', 'ä.ts');
    const moved = await runCliIn(root, 'gates', '--staged');
    expect(moved.stdout.match(/\S+ {2}no-bad(?=:)/g)).toEqual(['ä.ts  no-bad']);

    writeFileSync(join(root, '.paw', 'gates', 'listing.gate.mjs'), listing, 'utf8');
    const listed = await runCliIn(root, 'gates', '--staged');
    expect(listed.stdout.match(/\S+(?= {2}seen:)/g)).toEqual(['ä.ts', 'gone.ts', 'old.ts']);
  }, 60000);

  it('lets one refused commit through once the operator approved it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'paw-approve-'));
    git(root, 'init', '-q');
    expect((await runCliIn(root, 'init')).code).toBe(0);
    mkdirSync(join(root, '.paw', 'gates'), { recursive: true });
    const firm = NO_BAD.replace("appliesTo: ['.ts'],", "appliesTo: ['.ts'], noDirectives: true, approvable: true,");
    expect(firm).toContain('approvable');
    writeFileSync(join(root, '.paw', 'gates', 'no-bad.gate.mjs'), firm, 'utf8');
    writeFileSync(join(root, 'a.ts'), 'BADCODE\n', 'utf8');
    git(root, 'add', '-A');
    const env = envWithPawShim();
    const commit = (): string => {
      try {
        gitWith(env, root, 'commit', '-q', '-m', 'x');
        return 'committed';
      } catch (err) {
        const e = err as { stdout: string; stderr: string };
        return `${e.stdout}${e.stderr}`;
      }
    };
    expect(commit()).toMatch(/the user can approve this commit[^]*Agent: /);
    const approvals = createNodeCommitApprovals(root);
    const [request] = await approvals.list();
    expect((await approvals.approve(request.id)).ok).toBe(true);
    expect(commit()).toBe('committed');

    writeFileSync(join(root, 'b.ts'), 'BADCODE\n', 'utf8');
    git(root, 'add', '-A');
    expect(commit()).toContain('the user can approve this commit');
    expect((await approvals.list()).map(({ state }) => state)).toEqual(['open', 'used']);
  }, 60000);

  it('finds a secret at commit in an ignored folder and in .paw', async () => {
    const root = mkdtempSync(join(tmpdir(), 'paw-secrets-'));
    git(root, 'init', '-q');
    expect((await runCliIn(root, 'init')).code).toBe(0);
    const secrets = NO_BAD.replaceAll("'no-bad'", "'secrets'").replace("['.ts']", "['.ts', '.json']").replace("targetFiles(['.ts'])", "targetFiles(['.ts', '.json'])");
    mkdirSync(join(root, '.paw', 'gates'), { recursive: true });
    mkdirSync(join(root, 'tests'));
    writeFileSync(join(root, '.paw', 'gates', 'secrets.gate.mjs'), secrets, 'utf8');
    writeFileSync(join(root, '.pawignore'), 'tests\n', 'utf8');
    git(root, 'add', '-A');
    const env = envWithPawShim();
    expect(() => gitWith(env, root, 'commit', '-q', '-m', 'clean')).not.toThrow();

    writeFileSync(join(root, 'tests', 'fixture.ts'), 'BADCODE\n', 'utf8');
    writeFileSync(join(root, '.paw', 'notes.json'), '"BADCODE"\n', 'utf8');
    git(root, 'add', '-A');
    let refused = '';
    try {
      gitWith(env, root, 'commit', '-q', '-m', 'bad');
    } catch (err) {
      const e = err as { stdout: string; stderr: string };
      refused = `${e.stdout}${e.stderr}`;
    }
    expect(refused).toContain('tests/fixture.ts');
    expect(refused).toContain('.paw/notes.json');
    expect(git(root, 'log', '--format=%s')).toBe('clean\n');
  }, 120000);
});

describe('cli init (e2e)', () => {
  it('attaches a repository whose pre-commit hook runs the gates and whose runtime files git ignores', async () => {
    const root = mkdtempSync(join(tmpdir(), 'paw-init-'));
    git(root, 'init', '-q');
    const init = await runCliIn(root, 'init');
    expect(init.code).toBe(0);
    expect(init.stdout).toContain('.paw/.gitignore');

    mkdirSync(join(root, '.paw', 'gates'), { recursive: true });
    writeFileSync(join(root, '.paw', 'gates', 'no-bad.gate.mjs'), NO_BAD, 'utf8');
    writeFileSync(join(root, '.paw', 'daemon.token'), 'secret', 'utf8');
    writeFileSync(join(root, '.paw', 'paw.sqlite'), '', 'utf8');
    writeFileSync(join(root, '.paw', 'openproject.backend.env'), 'KEY=secret\n', 'utf8');
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'ok.ts'), 'export const ok = 1;\n', 'utf8');
    git(root, 'add', '-A');
    const staged = git(root, 'diff', '--cached', '--name-only');
    expect(staged).toContain('.paw/config.json');
    expect(staged).toContain('.paw/.gitignore');
    expect(staged).not.toMatch(/daemon\.token|paw\.sqlite|backend\.env/);

    const env = envWithPawShim();
    expect(() => gitWith(env, root, 'commit', '-q', '-m', 'clean')).not.toThrow();

    writeFileSync(join(root, 'src', 'bad.ts'), 'export const bad = 1; // BADCODE\n', 'utf8');
    git(root, 'add', 'src/bad.ts');
    let refused = '';
    try {
      gitWith(env, root, 'commit', '-q', '-m', 'bad');
    } catch (err) {
      const e = err as { stdout: string; stderr: string };
      refused = `${e.stdout}${e.stderr}`;
    }
    expect(refused).toContain('BADCODE forbidden');
    expect(git(root, 'log', '--format=%s')).toBe('clean\n');
  }, 120000);
});

describe('cli violations (e2e)', () => {
  it('lists on a bare `paw violations`, reporting a repository no daemon serves, exit 1', async () => {
    const root = repoWithConfig({});
    const listed = await runCliIn(root, 'violations');
    expect(listed.stdout).toContain('violations: no daemon is running for this repository');
    expect(listed.code).toBe(1);
  }, 60000);
});

describe('cli providers (e2e)', () => {
  it('adds a provider from a piped key, hints each missing step, and removes it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'paw-providers-'));
    git(root, 'init', '-q');

    const empty = await runCliIn(root, 'providers');
    expect(empty.code).toBe(0);
    expect(empty.stdout).toContain('providers: none configured');
    expect(empty.stdout).toContain('hint: add a provider: paw providers add <name> --base-url <url> --model <id>');

    const add = ['providers', 'add', 'acme', '--base-url', 'http://llm.acme.test/v1', '--model', 'acme-large'];
    const keyless = await runCliWithInput(root, '', ...add);
    expect(keyless.code).toBe(1);
    expect(keyless.stdout).toContain('providers: provider "acme": no key given');

    const added = await runCliWithInput(root, 'sk-acme-secret\n', ...add);
    expect(added.code).toBe(0);
    expect(added.stdout).toContain('providers: wrote .paw/acme.provider.env · key 14 chars');
    expect(added.stdout).toContain('  acme · openai · http://llm.acme.test/v1 · model acme-large · key 14 chars');
    expect(added.stdout).toContain(
      'hint: declare model "acme-large": paw config model acme-large --context N --max-output N --cost <tier>',
    );
    expect(`${added.stdout}${added.stderr}`).not.toContain('sk-acme-secret');
    expect(readFileSync(join(root, '.paw', 'acme.provider.env'), 'utf8')).toBe(
      'TYPE=openai\nBASE_URL=http://llm.acme.test/v1\nMODEL=acme-large\nKEY=sk-acme-secret\n',
    );
    git(root, 'add', '-A');
    const staged = git(root, 'diff', '--cached', '--name-only');
    expect(staged).toContain('.paw/.gitignore');
    expect(staged).not.toContain('acme.provider.env');

    const declared = await runCliIn(
      root, 'config', 'model', 'acme-large', '--context', '64000', '--max-output', '8192', '--cost', 'cheap', '--tools',
    );
    expect(declared.code).toBe(0);
    const ready = await runCliIn(root, 'providers');
    expect(ready.stdout).not.toContain('hint:');
    writeFileSync(join(root, 'plan.swarm.mjs'), readFileSync(join(FIX, 'demo.swarm.mjs'), 'utf8'), 'utf8');
    const doctor = await runCliIn(root, 'swarm', 'doctor', 'plan.swarm.mjs', '--live');
    expect(doctor.stdout).toContain('✓ role-binding — edit.apply → acme-large');

    const removed = await runCliIn(root, 'providers', 'remove', 'acme');
    expect(removed.code).toBe(0);
    expect(removed.stdout).toContain('providers: removed .paw/acme.provider.env');
    expect(existsSync(join(root, '.paw', 'acme.provider.env'))).toBe(false);
    const again = await runCliIn(root, 'providers', 'remove', 'acme');
    expect(again.code).toBe(1);
    expect(again.stdout).toContain('provider "acme" is not configured; list them with paw providers');
  }, 120000);
});
