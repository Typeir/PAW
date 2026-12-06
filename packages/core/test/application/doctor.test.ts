/**
 * PAW Doctor Service Tests
 *
 * @fileoverview Test combined verdict. Clean install, config problem, blocking
 * role, stray binding, unknown connector, leftover modules key, both at
 * once. Cover `doctor.ts` to 100%.
 *
 * @module @paw/core/test/application/doctor
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import type { ModelCapabilities, RoleDeclaration } from '../../src/domain/role.js';
import type { ModelPort } from '../../src/ports/index.js';
import type { RoleRegistry } from '../../src/application/roleRegistry.js';
import { runDoctor } from '../../src/application/doctor.js';

const KNOWN = ['copilot-hooks'];
const port: ModelPort = { complete: async () => ({ content: '', inputTokens: 0, outputTokens: 0 }) };
const CAP: ModelCapabilities = {
  contextTokens: 128_000,
  maxOutputTokens: 8_192,
  tools: true,
  structuredOutput: true,
  reasoning: true,
  vision: false,
  costClass: 'cheap',
};

const role = (id: string, optional: boolean): RoleDeclaration => ({
  id,
  owner: 'test',
  purpose: 'p',
  optional,
  requires: {
    minContextTokens: 32_000,
    maxOutputTokens: 4_096,
    tools: true,
    structuredOutput: false,
    reasoning: false,
    vision: false,
    costClass: 'standard',
    latencyClass: 'batch',
  },
});

const goodConfig = { root: '.paw', gatesDir: '.paw/gates', connector: 'copilot-hooks' };
const boundRegistry: RoleRegistry = {
  declarations: new Map([['edit.apply', role('edit.apply', false)]]),
  bindings: new Map([['edit.apply', { modelId: 'm', capabilities: CAP, port }]]),
};

describe('runDoctor', () => {
  it('is ok when the config is sound and all required roles are satisfied', () => {
    const rep = runDoctor(goodConfig, boundRegistry, KNOWN);
    expect(rep.ok).toBe(true);
    expect(rep.config).toEqual([]);
    expect(rep.roles).toHaveLength(1);
  });

  it('is not ok when the config has a problem', () => {
    const rep = runDoctor({ ...goodConfig, connector: 'mystery' }, boundRegistry, KNOWN);
    expect(rep.ok).toBe(false);
    expect(rep.config[0].field).toBe('connector');
  });

  it('is not ok when a required role is blocking', () => {
    const reg: RoleRegistry = {
      declarations: new Map([['edit.apply', role('edit.apply', false)]]),
      bindings: new Map(),
    };
    const rep = runDoctor(goodConfig, reg, KNOWN);
    expect(rep.ok).toBe(false);
    expect(rep.roles[0].blocking).toBe(true);
  });

  it('is not ok when a binding names a role PAW does not declare', () => {
    const reg: RoleRegistry = {
      declarations: boundRegistry.declarations,
      bindings: new Map([
        ['edit.apply', { modelId: 'm', capabilities: CAP, port }],
        ['review.judge', { modelId: 'm', capabilities: CAP, port }],
      ]),
    };
    const rep = runDoctor(goodConfig, reg, KNOWN);
    expect(rep.ok).toBe(false);
    expect(rep.config).toEqual([
      {
        field: 'roles.review.judge',
        message:
          'role "review.judge" is not a PAW role; remove the binding with paw config unbind review.judge',
      },
    ]);
  });

  it('names each declared connector the catalogue does not hold, with the verb that removes it', () => {
    const rep = runDoctor(
      { ...goodConfig, connectors: ['claude-hooks', 'taiga', 'openproject'] },
      boundRegistry,
      KNOWN,
    );
    expect(rep.ok).toBe(false);
    expect(rep.config).toEqual([
      {
        field: 'connectors.taiga',
        message: 'unknown connector "taiga"; remove it with paw connectors disable taiga',
      },
      {
        field: 'connectors.openproject',
        message: 'unknown connector "openproject"; remove it with paw connectors disable openproject',
      },
    ]);
  });

  it('names the gate that replaces a former linter connector', () => {
    const rep = runDoctor({ ...goodConfig, connectors: ['eslint', 'tsc'] }, boundRegistry, KNOWN);
    expect(rep.ok).toBe(false);
    expect(rep.config).toEqual(
      ['eslint', 'tsc'].map((id) => ({
        field: `connectors.${id}`,
        message: `"${id}" no longer runs as a connector; add .paw/gates/${id}.gate.mjs (docs/16-linters-as-gates.md in PAW), then paw connectors disable ${id}`,
      })),
    );
  });

  it('reports a leftover modules key after the unknown connectors, even when it is empty', () => {
    const rep = runDoctor(
      { ...goodConfig, connectors: ['rally'], modules: [] },
      boundRegistry,
      KNOWN,
    );
    expect(rep.ok).toBe(false);
    expect(rep.config.map((problem) => problem.field)).toEqual(['connectors.rally', 'modules']);
    expect(rep.config[1].message).toBe(
      'this PAW has no modules; delete the "modules" key from the config file',
    );
  });

  it('reports only the root problem for a config that is not an object', () => {
    expect(runDoctor(null, boundRegistry, KNOWN).config).toEqual([
      { field: '(root)', message: 'config must be an object' },
    ]);
    expect(runDoctor('modules', boundRegistry, KNOWN).config).toHaveLength(1);
  });

  it('reports both a config problem and a role problem together', () => {
    const reg: RoleRegistry = {
      declarations: new Map([['edit.apply', role('edit.apply', false)]]),
      bindings: new Map(),
    };
    const rep = runDoctor({}, reg, KNOWN);
    expect(rep.ok).toBe(false);
    expect(rep.config.length).toBeGreaterThan(0);
    expect(rep.roles[0].blocking).toBe(true);
  });
});
