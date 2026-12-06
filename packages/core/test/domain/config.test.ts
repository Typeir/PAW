/**
 * PAW config validation tests.
 *
 * @fileoverview Fire `validateConfig` at valid config, non-object, all fields
 * gone, unknown connector, bad escalation switch, bad block threshold, and bad
 * protected paths. Cover `config.ts` to 100%.
 *
 * @module @paw/core/test/domain/config
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import { readEscalation, validateConfig } from '../../src/domain/config.js';

const KNOWN = ['copilot-hooks', 'copilot-sdk'];

describe('validateConfig', () => {
  it('accepts a well-formed config', () => {
    expect(
      validateConfig(
        { root: '.paw', gatesDir: '.paw/gates', connector: 'copilot-hooks' },
        KNOWN,
      ),
    ).toEqual([]);
  });

  it('rejects a non-object outright', () => {
    expect(validateConfig(null, KNOWN)).toEqual([
      { field: '(root)', message: 'config must be an object' },
    ]);
  });

  it('flags every missing required field', () => {
    const problems = validateConfig({}, KNOWN);
    expect(problems.map((p) => p.field)).toEqual(['root', 'gatesDir', 'connector']);
  });

  it('flags an unresolvable connector', () => {
    const problems = validateConfig(
      { root: 'a', gatesDir: 'b', connector: 'anthropic-mystery' },
      KNOWN,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0].field).toBe('connector');
    expect(problems[0].message).toContain('unknown connector');
  });

  it('flags an escalation switch that is not a boolean', () => {
    expect(
      validateConfig(
        { root: 'a', gatesDir: 'b', connector: 'copilot-hooks', escalateViolations: 'yes' },
        KNOWN,
      ),
    ).toEqual([
      { field: 'escalateViolations', message: 'escalateViolations must be true or false' },
    ]);
  });

  it('flags a block threshold that is no severity', () => {
    expect(
      validateConfig(
        { root: 'a', gatesDir: 'b', connector: 'copilot-hooks', blockOn: 'everything' },
        KNOWN,
      ),
    ).toEqual([{ field: 'blockOn', message: 'blockOn must be "critical" or "warning"' }]);
  });
});

describe('validateConfig on protectedPaths', () => {
  const check = (protectedPaths: unknown): string[] =>
    validateConfig({ root: 'a', gatesDir: 'b', connector: 'copilot-hooks', protectedPaths }, KNOWN).map(
      (problem) => problem.field,
    );

  it('accepts a list of globs and flags everything else', () => {
    expect(check(['.paw/gates/**'])).toEqual([]);
    expect(check('.paw/gates/**')).toEqual(['protectedPaths']);
    expect(check(['.paw\\gates'])).toEqual(['protectedPaths']);
  });
});

describe('readEscalation', () => {
  it('is off by default and follows the switch', () => {
    expect(readEscalation({})).toEqual({ ok: true, on: false });
    expect(readEscalation({ escalateViolations: true })).toEqual({ ok: true, on: true });
    expect(readEscalation({ escalateViolations: false })).toEqual({ ok: true, on: false });
  });
});
