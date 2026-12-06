/**
 * PAW Node Protected Path Tests
 *
 * @fileoverview Run the adapter against a temp repo: absolute, relative and
 * climbing targets, files that do not exist yet, links in and out of the repo,
 * dangling links, a link loop, case, and Windows path spellings.
 *
 * @module @paw/adapters/test/file/nodeProtectedPaths
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createNodeProtectedPaths } from '../../src/index.js';

const GLOBS = ['.paw/gates/**', '.paw/config.json', '.pawignore'];

let base = '';
let root = '';

const link = (target: string, path: string): void => symlinkSync(target, path, 'junction');

const find = (
  paths: readonly string[],
  platform?: NodeJS.Platform,
): Promise<readonly string[]> => createNodeProtectedPaths(root, async () => GLOBS, platform)(paths);

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'paw-protected-'));
  root = join(base, 'repo');
  mkdirSync(join(root, '.paw', 'gates'), { recursive: true });
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, '.paw', 'config.json'), '{}');
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

describe('createNodeProtectedPaths', () => {
  it('returns the protected targets as given, existing or not', async () => {
    const absolute = join(root, '.paw', 'config.json');
    const fresh = '.paw/gates/new/a.gate.mjs';
    expect(await find(['src/a.ts', absolute, fresh])).toEqual([absolute, fresh]);
  });

  it('collapses .. segments', async () => {
    const climbing = `${root}/src/../.paw/config.json`;
    expect(await find(['src/../.pawignore', climbing])).toEqual(['src/../.pawignore', climbing]);
  });

  it('protects nothing outside the repo', async () => {
    expect(await find([join(base, '.pawignore'), '../.pawignore', '/.pawignore'])).toEqual([]);
  });

  it('reads no globs without a target, and protects nothing without globs', async () => {
    let reads = 0;
    const findNone = createNodeProtectedPaths(root, async () => {
      reads += 1;
      return [];
    });
    expect(await findNone([])).toEqual([]);
    expect(reads).toBe(0);
    expect(await findNone(['.pawignore'])).toEqual([]);
  });

  it('follows a link that leads to a protected file, from inside and outside the repo', async () => {
    link(join(root, '.paw'), join(root, 'src', 'state'));
    link(root, join(base, 'alias'));
    const outside = join(base, 'alias', '.paw', 'config.json');
    expect(await find(['src/state/config.json', 'src/state/gates/new.mjs', outside])).toEqual([
      'src/state/config.json',
      'src/state/gates/new.mjs',
      outside,
    ]);
  });

  it('protects the path itself when it is a link to somewhere else', async () => {
    rmSync(join(root, '.paw', 'gates'), { recursive: true });
    link(join(root, 'src'), join(root, '.paw', 'gates'));
    expect(await find(['.paw/gates/a.mjs'])).toEqual(['.paw/gates/a.mjs']);
  });

  it('follows a dangling link, and ends at a link loop', async () => {
    link(join(root, '.paw', 'gates', 'later'), join(root, 'src', 'dangling'));
    link(join(root, 'src', 'two'), join(root, 'src', 'one'));
    link(join(root, 'src', 'one'), join(root, 'src', 'two'));
    expect(await find(['src/dangling/a.mjs', 'src/one/a.mjs'])).toEqual(['src/dangling/a.mjs']);
  });

  it('ends at the top when no part of the root exists', async () => {
    const missing = createNodeProtectedPaths(
      process.platform === 'win32' ? '\\\\.\\paw-none\\repo' : '/paw-none/repo',
      async () => GLOBS,
    );
    expect(await missing(['.pawignore', 'a.ts'])).toEqual(['.pawignore']);
  });

  it('ignores case on Windows and macOS only', async () => {
    const path = '.paw/GATES/new.mjs';
    expect(await find([path], 'win32')).toEqual([path]);
    expect(await find([path], 'darwin')).toEqual([path]);
  });

  it('reads Windows spellings of the same file', async () => {
    const spellings = ['.paw/config.json::$DATA', '.paw::$INDEX_ALLOCATION/config.json'];
    expect(await find(spellings, 'win32')).toEqual(spellings);
  });

  it.runIf(process.platform === 'win32')('reads Windows absolute spellings', async () => {
    const file = join(root, '.paw', 'config.json');
    const slashed = file.replace(/\\/g, '/');
    const spellings = [
      file.toUpperCase(),
      slashed.toLowerCase(),
      `\\\\?\\${file}`,
      slashed.replace(/^([A-Za-z]):/, '/$1'),
      `${file}.`,
    ];
    expect(await find(spellings)).toEqual(spellings);
  });
});
