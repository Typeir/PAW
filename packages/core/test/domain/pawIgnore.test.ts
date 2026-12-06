/**
 * PAW Ignore File Tests
 *
 * @fileoverview Cover `pawIgnoreMatcher`: built-in skips, comments, bare names at
 * any depth, anchored paths, directory coverage, and each glob token.
 *
 * @module @paw/core/test/domain/pawIgnore
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { pawIgnoreMatcher } from '../../src/domain/pawIgnore.js';

describe('pawIgnoreMatcher', () => {
  it.each([
    ['tests', 'tests/unit/a.test.ts', true],
    ['tests', 'packages/x/tests/a.ts', true],
    ['tests', 'src/contests.ts', false],
    ['tests', 'src/tests.ts', false],
    ['tests/', 'tests/a.ts', true],
    ['.git', '.github/hooks/hooks.json', false],
    ['.github', '.github/scripts/a.ts', true],
    ['scripts/metadata/*', 'scripts/metadata/a.ts', true],
    ['scripts/metadata/*', 'scripts/metadata/extraction/featurePatterns.ts', true],
    ['scripts/metadata/*', 'scripts/metadataOther/a.ts', false],
    ['scripts/metadata/*', 'packages/scripts/metadata/a.ts', false],
    ['public/full-size', 'public/full-size/a.png', true],
    ['public/full-size', 'public/full-size-b/a.png', false],
    ['/build', 'build/a.ts', true],
    ['/build', 'src/build/a.ts', false],
    ['memories/**', 'memories/a/b.md', true],
    ['**/gen/*.ts', 'gen/a.ts', true],
    ['**/gen/*.ts', 'src/x/gen/a.ts', true],
    ['src/**/gen', 'src/gen/a.ts', true],
    ['src/a**z.ts', 'src/a/b/z.ts', true],
    ['*.gen.ts', 'src/a.gen.ts', true],
    ['*.gen.ts', 'src/aXgenXts', false],
    ['src/?.ts', 'src/a.ts', true],
    ['src/?.ts', 'src/ab.ts', false],
    ['src/[id]/(x)', 'src/[id]/(x)/page.tsx', true],
  ])('line "%s" on %s is %s', (line, path, expected) => {
    expect(pawIgnoreMatcher(line)(path)).toBe(expected);
  });

  it('skips the built-in directories without a file, and nothing else', () => {
    const ignored = pawIgnoreMatcher('');
    for (const dir of ['.paw', '.git', 'node_modules', 'dist', 'coverage', '.next']) {
      expect(ignored(`packages/x/${dir}/a.ts`)).toBe(true);
    }
    expect(ignored('.claude/worktrees/one/src/a.ts')).toBe(true);
    expect(ignored('.claude/skills/a.md')).toBe(false);
    expect(ignored('src/a.ts')).toBe(false);
  });

  it('skips comments, blank lines and a bare slash, and reads CRLF', () => {
    const ignored = pawIgnoreMatcher('# src\r\n\r\n/\r\n  gen  \r\n');
    expect(ignored('src/a.ts')).toBe(false);
    expect(ignored('gen/a.ts')).toBe(true);
  });

  it('reads a backslashed path', () => {
    expect(pawIgnoreMatcher('gen')('src\\gen\\a.ts')).toBe(true);
  });

  it('never ignores a path that climbs out of an ignored directory', () => {
    expect(pawIgnoreMatcher('tests')('tests/../src/a.ts')).toBe(false);
  });
});
