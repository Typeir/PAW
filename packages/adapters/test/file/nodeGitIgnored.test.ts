/**
 * PAW Node Git-Ignored Tests
 *
 * @fileoverview Run `gitIgnored` against real temp repositories: ignored,
 * tracked despite an ignore rule, inside a submodule, inside `.git`, and a
 * directory that is no repository.
 *
 * @module @paw/adapters/test/file/nodeGitIgnored
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gitIgnored } from '../../src/index.js';

let root = '';

/**
 * Write a file under the temp directory.
 *
 * @param {string} file - Path relative to it.
 * @param {string} [text] - Contents.
 */
const write = (file: string, text = 'x\n'): void => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text, 'utf8');
};

/**
 * Run git in a directory under the temp directory.
 *
 * @param {string} dir - Directory relative to it.
 * @param {string[]} args - Git arguments.
 */
const git = (dir: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], {
    cwd: join(root, dir),
    stdio: 'pipe',
  });
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'paw-gitignored-'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('gitIgnored', () => {
  it('names ignored files, and not a tracked one an ignore rule matches', () => {
    git('.', 'init', '-q');
    write('.gitignore', 'gen/\n*.env\n');
    write('gen/out.js');
    write('gen/kept.js');
    write('a b.env');
    write('.paw/config.json');
    git('.', 'add', '-f', 'gen/kept.js');
    const paths = ['gen/out.js', 'gen/kept.js', 'a b.env', '.paw/config.json'];
    expect(gitIgnored(root, paths)).toEqual(new Set(['gen/out.js', 'a b.env']));
  });

  it('always names files inside .git', () => {
    git('.', 'init', '-q');
    expect(gitIgnored(root, ['.git/config'])).toEqual(new Set(['.git/config']));
    expect(gitIgnored(root, ['.git/config', 'a.ts'])).toEqual(new Set(['.git/config']));
  });

  it('asks the submodule about its files, also from a git hook of the outer repository', () => {
    mkdirSync(join(root, 'inner'));
    mkdirSync(join(root, 'outer'));
    git('inner', 'init', '-q');
    write('inner/.gitignore', 'cache/\n');
    git('inner', 'add', '-A');
    git('inner', 'commit', '-qm', 'inner');
    git('outer', 'init', '-q');
    write('outer/.gitignore', '*.log\n');
    git('outer', '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', '../inner', 'sub');
    write('outer/sub/cache/a.txt');
    write('outer/sub/doc.log');
    write('outer/b.log');
    vi.stubEnv('GIT_DIR', join(root, 'outer', '.git'));
    const paths = ['sub/cache/a.txt', 'sub/doc.log', 'b.log'];
    expect(gitIgnored(join(root, 'outer'), paths)).toEqual(
      new Set(['sub/cache/a.txt', 'b.log']),
    );
  });

  it('applies the built-in skips where git has no answer', () => {
    vi.stubEnv('GIT_CEILING_DIRECTORIES', root);
    const paths = ['node_modules/a.js', 'src/a.ts', 'gone/b.ts'];
    expect(gitIgnored(root, paths)).toEqual(new Set(['node_modules/a.js']));
  });
});
