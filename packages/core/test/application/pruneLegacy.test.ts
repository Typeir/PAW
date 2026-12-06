/**
 * PAW Prune Legacy Tests
 *
 * @fileoverview Run the prune against an in-memory tree: planning removes
 * nothing, applying removes the plan, an unreadable config removes nothing.
 *
 * @module @paw/core/test/application/pruneLegacy
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { applyPrune, readPrunePlan } from '../../src/application/pruneLegacy.js';
import type { FileSystemPort, FileTreePort } from '../../src/ports/index.js';

/**
 * In-memory ports over one file map, recording directory removals.
 *
 * @param {Record<string, string>} seed - Absolute path to file text.
 * @returns {{ files: Map<string, string>; dirs: string[]; fs: FileSystemPort; tree: FileTreePort }} Ports and state.
 */
function memory(seed: Record<string, string>) {
  const files = new Map(Object.entries(seed));
  const dirs: string[] = [];
  const fs: FileSystemPort = {
    readText: async (path) => files.get(path) ?? '',
    writeText: async (path, content) => void files.set(path, content),
    appendText: async () => {},
    ensureDir: async () => {},
    setExecutable: async () => {},
  };
  const tree: FileTreePort = {
    listFiles: async (dir) =>
      [...files.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1)),
    removeFile: async (path) => void files.delete(path),
    removeEmptyDir: async (dir) => void dirs.push(dir),
  };
  return { files, dirs, fs, tree };
}

const LEFTOVERS = {
  '/repo/.paw/config.json': '{"runners":{},"surface":"all"}',
  '/repo/.paw/gateWrapper.ts': 'wrapper',
  '/repo/.paw/gates/mine.gate.ts': 'gate',
  '/repo/.paw/healthCheckTypes.ts': 'types',
  '/repo/.paw/hooks/mine.mjs': 'mine',
  '/repo/.paw/hooks/preToolUse.mjs': 'hook',
};

describe('readPrunePlan', () => {
  it('plans the removals and changes nothing', async () => {
    const { files, dirs, fs, tree } = memory(LEFTOVERS);
    const plan = await readPrunePlan('/repo', fs, tree);
    expect(plan.removes).toEqual(['.paw/gateWrapper.ts', '.paw/hooks/preToolUse.mjs']);
    expect(plan.kept.map((file) => file.path)).toEqual(['.paw/hooks/mine.mjs']);
    expect(Object.fromEntries(files)).toEqual(LEFTOVERS);
    expect(dirs).toEqual([]);
  });
});

describe('applyPrune', () => {
  it('removes generated files and the config key, and leaves gates and their types', async () => {
    const { files, dirs, fs, tree } = memory(LEFTOVERS);
    await applyPrune('/repo', fs, tree);
    expect([...files.keys()]).toEqual([
      '/repo/.paw/config.json',
      '/repo/.paw/gates/mine.gate.ts',
      '/repo/.paw/healthCheckTypes.ts',
      '/repo/.paw/hooks/mine.mjs',
    ]);
    const config = JSON.parse(files.get('/repo/.paw/config.json') as string);
    expect(config).toMatchObject({ surface: 'all' });
    expect(config).not.toHaveProperty('runners');
    expect(dirs.slice(0, 2)).toEqual(['/repo/.paw/hooks/_lib', '/repo/.paw/hooks']);
  });

  it('writes no config when no key is dropped', async () => {
    const { files, fs, tree } = memory({ '/repo/.paw/gateWrapper.ts': 'wrapper' });
    await applyPrune('/repo', fs, tree);
    expect(files.size).toBe(0);
  });

  it('removes nothing when the config is unreadable', async () => {
    const { files, fs, tree } = memory({ ...LEFTOVERS, '/repo/.paw/config.json': '{broken' });
    await expect(applyPrune('/repo', fs, tree)).rejects.toThrow(/not valid JSON/);
    expect(files.size).toBe(Object.keys(LEFTOVERS).length);
  });
});
