/**
 * PAW Legacy Layout Tests
 *
 * @fileoverview Cover `planPrune`: every generated name goes, every other file
 * stays with a reason, hooks a host config still runs stay, config keys drop.
 *
 * @module @paw/core/test/domain/legacyLayout
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { planPrune, type LegacyState } from '../../src/domain/legacyLayout.js';

const RUNTIME = [
  '.paw/hooks/postToolUse.mjs',
  '.paw/hooks/preToolUse.mjs',
  '.paw/hooks/sessionEndHealth.mjs',
  '.paw/hooks/sessionEndMemorySave.mjs',
  '.paw/hooks/sessionEndMissingTests.mjs',
  '.paw/hooks/userPromptSubmitted.mjs',
  '.paw/hooks/_lib/chunk-2HYCHHHY.mjs',
  '.paw/node_modules/sql.js/package.json',
  '.paw/node_modules/sql.js/dist/sql-wasm.wasm',
];

/**
 * Repo state with the given fields set and the rest empty.
 *
 * @param {Partial<LegacyState>} fields - Fields to set.
 * @returns {LegacyState} The state.
 */
const state = (fields: Partial<LegacyState>): LegacyState => ({
  files: [],
  config: '',
  hostConfig: '',
  ...fields,
});

describe('planPrune', () => {
  it('plans nothing for a repo with no leftovers', () => {
    const plan = planPrune(state({ config: '{"root":".paw"}' }));
    expect(plan).toMatchObject({ removes: [], kept: [], droppedKeys: [], config: null });
  });

  it('removes every file the old sync generated', () => {
    const files = ['.paw/gateContext.ts', '.paw/gateWrapper.ts', '.paw/sdk-session.ts', ...RUNTIME];
    const plan = planPrune(state({ files }));
    expect(plan.removes).toEqual(files);
    expect(plan.kept).toEqual([]);
  });

  it.each([
    '.paw/hooks/preToolUseMine.mjs',
    '.paw/hooks/preToolUse.ts',
    '.paw/hooks/_lib/helpers.mjs',
    '.paw/hooks/nested/preToolUse.mjs',
    '.paw/healthCheckTypes.ts',
    '.paw/gates/mine.gate.ts',
  ])('keeps %s, which PAW did not write', (path) => {
    const plan = planPrune(state({ files: [path] }));
    expect(plan.removes).toEqual([]);
    expect(plan.kept).toEqual([{ path, reason: 'not written by PAW' }]);
  });

  it('keeps plugins and says nothing loads them', () => {
    const path = '.paw/plugins/session-end/mine.ts';
    const plan = planPrune(state({ files: [path] }));
    expect(plan.removes).toEqual([]);
    expect(plan.kept[0].reason).toContain('PAW loads no plugins');
  });

  it('leaves a full sql.js install whole', () => {
    const files = [...RUNTIME, '.paw/node_modules/sql.js/README.md'];
    const plan = planPrune(state({ files }));
    expect(plan.removes).toEqual(RUNTIME.filter((path) => path.startsWith('.paw/hooks/')));
    expect(plan.kept).toEqual([]);
  });

  it.each(['node .paw/hooks/preToolUse.mjs', 'node .paw\\\\hooks\\\\preToolUse.mjs'])(
    'keeps the hook runtime while the host config runs "%s"',
    (command) => {
      const plan = planPrune(
        state({ files: ['.paw/gateWrapper.ts', ...RUNTIME], hostConfig: `{"command":"${command}"}` }),
      );
      expect(plan.removes).toEqual(['.paw/gateWrapper.ts']);
      expect(plan.kept.map((file) => file.path)).toEqual(RUNTIME);
      expect(plan.kept[0].reason).toContain('.github/hooks/hooks.json still runs .paw/hooks');
    },
  );

  it('drops the runners key and keeps the rest of the config', () => {
    const plan = planPrune(state({ config: '{"runners":{".gate.ts":"tsx"},"surface":"all"}' }));
    expect(plan.droppedKeys).toEqual(['runners']);
    const config = JSON.parse(plan.config as string);
    expect(config.runners).toBeUndefined();
    expect(config.surface).toBe('all');
  });

  it('throws on an unreadable config', () => {
    expect(() => planPrune(state({ config: '{broken' }))).toThrow(/not valid JSON/);
  });

  it('lists child directories before their parents', () => {
    const { emptyDirs } = planPrune(state({}));
    for (const [index, dir] of emptyDirs.entries()) {
      expect(emptyDirs.slice(0, index).some((earlier) => dir.startsWith(`${earlier}/`))).toBe(false);
    }
  });
});
