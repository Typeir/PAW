/**
 * PAW Node File Tree Adapter Tests
 *
 * @fileoverview Run adapter against a temp dir: recursive listing, links not
 * followed, removal of files and of empty directories only.
 *
 * @module @paw/adapters/test/file/nodeFileTree
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createNodeFileTree } from '../../src/file/nodeFileTree.js';

const tree = createNodeFileTree();
let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'paw-filetree-'));
  await mkdir(join(dir, 'tree', 'nested'), { recursive: true });
  await writeFile(join(dir, 'tree', 'b.txt'), 'b');
  await writeFile(join(dir, 'tree', 'nested', 'a.txt'), 'a');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('createNodeFileTree', () => {
  it('lists files recursively, relative and slash-separated', async () => {
    expect(await tree.listFiles(join(dir, 'tree'))).toEqual(['b.txt', 'nested/a.txt']);
  });

  it('lists a missing directory as empty', async () => {
    expect(await tree.listFiles(join(dir, 'nope'))).toEqual([]);
  });

  it('follows no link, as the listed directory or inside it', async () => {
    await mkdir(join(dir, 'outer'));
    await symlink(join(dir, 'tree'), join(dir, 'outer', 'link'), 'junction');
    expect(await tree.listFiles(join(dir, 'outer'))).toEqual([]);
    expect(await tree.listFiles(join(dir, 'outer', 'link'))).toEqual([]);
  });

  it('propagates an error other than absence', async () => {
    await expect(tree.listFiles('bad\0path')).rejects.toThrow();
  });

  it('removes a file, and accepts one already gone', async () => {
    const path = join(dir, 'tree', 'b.txt');
    await tree.removeFile(path);
    await tree.removeFile(path);
    expect(existsSync(path)).toBe(false);
  });

  it('removes an empty directory and leaves one that holds a file', async () => {
    await mkdir(join(dir, 'empty'));
    await tree.removeEmptyDir(join(dir, 'empty'));
    await tree.removeEmptyDir(join(dir, 'tree'));
    await tree.removeEmptyDir(join(dir, 'nope'));
    expect(existsSync(join(dir, 'empty'))).toBe(false);
    expect(existsSync(join(dir, 'tree', 'b.txt'))).toBe(true);
  });
});
