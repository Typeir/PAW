/**
 * PAW Gate Related Files Tests
 *
 * @fileoverview Pin how gates name related files: union across gates and paths,
 * paths made project-relative, gates without `related` skipped, and a rule that
 * throws or returns no string array reported and ignored.
 *
 * @module @paw/adapters/test/gate/relatedFiles
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import type { GateResult, QualityGate } from '@paw/core';
import { gateRelatedFiles } from '../../src/gate/relatedFiles.js';

const ROOT = 'C:/repo';

/**
 * Gate with an optional related rule.
 *
 * @param {string} id - Gate id.
 * @param {QualityGate['related']} [related] - Its related rule.
 * @returns {QualityGate} The gate.
 */
const gateWith = (id: string, related?: QualityGate['related']): QualityGate => ({
  id,
  name: id,
  port: 'custom',
  severity: 'critical',
  appliesTo: ['.ts'],
  ...(related === undefined ? {} : { related }),
  check: async (): Promise<GateResult> => ({
    gate: id,
    passed: true,
    severity: 'info',
    findings: [],
    stats: { filesChecked: 0, findingsCount: 0, durationMs: 0 },
  }),
});

const mirror = gateWith('test-gaps', (file) =>
  file.endsWith('.test.ts') ? [file.replace(/^tests\/unit\//, 'src/').replace(/\.test\.ts$/, '.ts')] : [],
);

describe('gateRelatedFiles', () => {
  it('unions what every gate names for every path, project-relative and once each', () => {
    const absolute = gateWith('abs', () => ['C:\\repo\\src\\a.ts', './src/b.ts']);
    const named = gateRelatedFiles(
      ROOT,
      [mirror, gateWith('plain'), absolute],
      ['tests/unit/a.test.ts', 'tests/unit/b.test.ts', 'README.md'],
      () => undefined,
    );
    expect(named).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('reports a rule that throws or returns no string array, and keeps the others', () => {
    const reasons: string[] = [];
    const broken = [
      gateWith('throws', () => {
        throw new Error('no mirror');
      }),
      gateWith('object', () => ({ length: 1 }) as unknown as readonly string[]),
      gateWith('numbers', () => [1] as unknown as readonly string[]),
      gateWith('raw', () => {
        throw 'plain';
      }),
    ];
    const named = gateRelatedFiles(ROOT, [...broken, mirror], ['tests/unit/a.test.ts'], (r) => reasons.push(r));
    expect(named).toEqual(['src/a.ts']);
    expect(reasons).toEqual([
      'gate throws related("tests/unit/a.test.ts") named nothing: no mirror',
      'gate object related("tests/unit/a.test.ts") named nothing: related must return an array of paths',
      'gate numbers related("tests/unit/a.test.ts") named nothing: related must return an array of paths',
      'gate raw related("tests/unit/a.test.ts") named nothing: plain',
    ]);
  });
});
