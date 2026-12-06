/**
 * PAW Code Watch Tests
 *
 * @fileoverview Run `watchCode` against temp packages: unchanged, edited, added
 * and removed sources, a dependency and its dependency, manifests, files outside
 * `src`, an edit while the process was loading, and a tree that went away.
 *
 * @module @paw/daemon/test/codeWatch
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { watchCode } from '../src/infrastructure/codeWatch.js';

let packages = '';

const put = (path: string, text: string): void => writeFileSync(join(packages, path), text);

const addPackage = (name: string, dependencies?: Record<string, string>): void => {
  mkdirSync(join(packages, name, 'src', 'deep'), { recursive: true });
  put(`${name}/package.json`, JSON.stringify({ name, dependencies }));
  put(`${name}/src/deep/a.ts`, 'one');
};

const watch = (startedAt = Date.now() + 1000): (() => boolean) =>
  watchCode(join(packages, 'cli'), startedAt);

beforeEach(() => {
  packages = mkdtempSync(join(tmpdir(), 'paw-code-'));
  addPackage('cli', { '@x/mid': 'file:../mid', '@x/core': 'file:../core', tsx: '^4.0.0' });
  addPackage('mid', { '@x/core': 'file:../core' });
  addPackage('core');
  addPackage('unrelated');
});

afterEach(() => {
  rmSync(packages, { recursive: true, force: true });
});

describe('watchCode', () => {
  it('stays current while nothing it loads changes', () => {
    const isCurrent = watch();
    expect(isCurrent()).toBe(true);
    put('unrelated/src/deep/a.ts', 'changed');
    put('cli/notes.md', 'x');
    expect(isCurrent()).toBe(true);
  });

  it.each([
    ['an edited source', () => put('cli/src/deep/a.ts', 'changed')],
    ['a source of a dependency', () => put('core/src/deep/a.ts', 'changed')],
    ['an added source', () => put('mid/src/b.ts', 'new')],
    ['a removed source', () => rmSync(join(packages, 'mid/src/deep/a.ts'))],
    ['a manifest', () => put('core/package.json', '{"name":"core","version":"2"}')],
    ['a new lockfile', () => put('cli/package-lock.json', '{}')],
    ['a source tree that is gone', () => rmSync(join(packages, 'mid'), { recursive: true })],
    ['an edit of the same size', () => utimesSync(join(packages, 'cli/src/deep/a.ts'), 1, 1)],
  ])('notices %s', (_name, change) => {
    const isCurrent = watch();
    change();
    expect(isCurrent()).toBe(false);
  });

  it('counts an edit made while the process was loading, and no file from the future', () => {
    for (const name of ['cli', 'mid', 'core']) {
      for (const file of ['package.json', 'src/deep', 'src/deep/a.ts']) {
        utimesSync(join(packages, name, file), 1, 1);
      }
    }
    const started = Date.now() - 10_000;
    const future = Date.now() / 1000 + 3600;
    utimesSync(join(packages, 'core/src/deep/a.ts'), future, future);
    expect(watch(started)()).toBe(true);
    const during = (started + 5000) / 1000;
    utimesSync(join(packages, 'core/src/deep/a.ts'), during, during);
    expect(watch(started)()).toBe(false);
  });
});
