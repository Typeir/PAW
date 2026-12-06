/**
 * PAW Node Ignore Test Tests
 *
 * @fileoverview Run the adapter against a temp repo: built-in skips without a
 * file, edits applied by the same instance, an unreadable file propagates.
 *
 * @module @paw/adapters/test/file/nodePawIgnore
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createNodePawIgnore } from '../../src/index.js';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'paw-ignore-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('createNodePawIgnore', () => {
  it('skips the built-in directories without a file', () => {
    const ignored = createNodePawIgnore(root);
    expect(ignored('node_modules/a.js')).toBe(true);
    expect(ignored('src/a.ts')).toBe(false);
  });

  it('applies edits to the file on the next call', () => {
    const ignored = createNodePawIgnore(root);
    writeFileSync(join(root, '.pawignore'), 'src\n');
    expect(ignored('src/a.ts')).toBe(true);
    writeFileSync(join(root, '.pawignore'), 'lib\n');
    expect(ignored('src/a.ts')).toBe(false);
    rmSync(join(root, '.pawignore'));
    expect(ignored('lib/a.ts')).toBe(false);
  });

  it('propagates a read error', () => {
    mkdirSync(join(root, '.pawignore'));
    expect(() => createNodePawIgnore(root)('src/a.ts')).toThrow();
  });
});
