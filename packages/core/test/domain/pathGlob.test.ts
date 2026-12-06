/**
 * PAW Path Glob Tests
 *
 * @fileoverview Cover `pathGlobMatcher`: case, an empty glob, and a climbing
 * path. The glob table itself runs in the `pawIgnore` tests.
 *
 * @module @paw/core/test/domain/pathGlob
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { pathGlobMatcher } from '../../src/domain/pathGlob.js';

describe('pathGlobMatcher', () => {
  it('regards case unless told otherwise', () => {
    expect(pathGlobMatcher(['Gen/*.ts'])('gen/a.ts')).toBe(false);
    expect(pathGlobMatcher(['Gen/*.ts'], true)('gen/A.TS')).toBe(true);
  });

  it('matches nothing for a bare slash or an empty list', () => {
    expect(pathGlobMatcher(['/'])('a.ts')).toBe(false);
    expect(pathGlobMatcher([])('a.ts')).toBe(false);
  });

  it('matches no path that climbs', () => {
    expect(pathGlobMatcher(['a'])('../a')).toBe(false);
  });
});
