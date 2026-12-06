/**
 * PAW Protected Globs In Force Tests
 *
 * @fileoverview Cover `createProtectedGlobs`: a fresh read per call, refused
 * entries, the commit approvals, and an unreadable config before and after a good one.
 *
 * @module @paw/cli/test/unit/protectedGlobs
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { APPROVALS_FILE } from '@paw/core';
import { createProtectedGlobs } from '../../src/application/protectedGlobs.js';

describe('createProtectedGlobs', () => {
  it('reads fresh, keeps the last globs while the config is broken, and warns', async () => {
    let text = '{';
    const warned: string[] = [];
    const read = createProtectedGlobs(
      async () => JSON.parse(text) as Record<string, unknown>,
      (message) => warned.push(message),
    );
    expect(await read()).toEqual([APPROVALS_FILE]);
    expect(warned.splice(0)).toEqual([expect.stringContaining('protected paths unchanged')]);

    text = '{ "protectedPaths": ["a", "!b"] }';
    expect(await read()).toEqual([APPROVALS_FILE, 'a']);
    expect(warned.splice(0)).toEqual([expect.stringContaining('["!b"]')]);

    text = '{';
    expect(await read()).toEqual([APPROVALS_FILE, 'a']);
    expect(warned.splice(0)).toHaveLength(1);

    text = '{}';
    expect(await read()).toEqual([APPROVALS_FILE]);
    expect(warned).toEqual([]);
  });
});
