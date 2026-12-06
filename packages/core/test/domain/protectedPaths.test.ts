/**
 * PAW Protected Path Tests
 *
 * @fileoverview Cover `readProtectedPaths` on absent, usable and refused values,
 * and `protectedPathMatcher` on globs, directories, case and worktree copies.
 *
 * @module @paw/core/test/domain/protectedPaths
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { protectedPathMatcher, readProtectedPaths } from '../../src/domain/protectedPaths.js';

describe('readProtectedPaths', () => {
  it('protects nothing by default and reads a list', () => {
    expect(readProtectedPaths({})).toEqual({ globs: [], problem: null });
    expect(readProtectedPaths({ protectedPaths: [' .paw/gates/** ', '/a'] })).toEqual({
      globs: ['.paw/gates/**', '/a'],
      problem: null,
    });
  });

  it('refuses a value that is no list', () => {
    expect(readProtectedPaths({ protectedPaths: 'a' })).toEqual({
      globs: [],
      problem: 'protectedPaths must be a list of globs',
    });
  });

  it.each([7, '', '  ', '/', '#a', ' !a', 'a\\b', '../a', 'a/../b'])(
    'refuses entry %j and keeps the others',
    (entry) => {
      const read = readProtectedPaths({ protectedPaths: [entry, 'b'] });
      expect(read.globs).toEqual(['b']);
      expect(read.problem).toContain(JSON.stringify([entry]));
    },
  );
});

describe('protectedPathMatcher', () => {
  const matches = protectedPathMatcher(['.paw/gates/**', '.paw/config.json', '.pawignore'], false);

  it.each([
    ['.paw/gates/a.gate.mjs', true],
    ['.paw\\gates\\lib\\a.mjs', true],
    ['.paw/gates', true],
    ['.paw/gates-old/a.mjs', false],
    ['.paw/config.json', true],
    ['.paw/config.json.bak', false],
    ['packages/x/.paw/config.json', false],
    ['.pawignore', true],
    ['src/a.ts', false],
    ['.claude/worktrees/one/.paw/config.json', true],
    ['.claude/worktrees/one/src/a.ts', false],
    ['.PAW/CONFIG.JSON', false],
  ])('%s is %s', (path, expected) => {
    expect(matches(path)).toBe(expected);
  });

  it('ignores case where the file system does', () => {
    expect(protectedPathMatcher(['.paw/config.json'], true)('.PAW/Config.json')).toBe(true);
  });
});
