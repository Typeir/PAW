/**
 * Connector Catalogue Tests
 *
 * @fileoverview Cover the baked-in catalogue, enabled-state resolution over a
 * config document (unknown and non-string entries dropped), the roster rows,
 * and the enable/disable config edits: unknown ids refused, enabling
 * idempotent, disabling absent ids a no-op, and the declared ids the
 * catalogue does not hold.
 *
 * @module @paw/core/test/domain/connectors
 */

import { describe, expect, it } from 'vitest';
import {
  VENDOR_CONNECTORS,
  connectorRoster,
  enabledConnectorIds,
  knownConnector,
  unknownConnectorIds,
} from '../../src/domain/connectors.js';
import { disableConnector, enableConnector } from '../../src/application/configBinding.js';

describe('the vendor catalogue', () => {
  it('ships two hosts', () => {
    expect(VENDOR_CONNECTORS.map((c) => [c.id, c.kind])).toEqual([
      ['copilot-hooks', 'host'],
      ['claude-hooks', 'host'],
    ]);
    expect(knownConnector('claude-hooks')).toBe(true);
    expect(knownConnector('jenkins')).toBe(false);
  });
});

describe('enabledConnectorIds', () => {
  it('reads enabled ids in catalogue order, dropping unknown and non-string entries', () => {
    expect(enabledConnectorIds({ connectors: ['claude-hooks', 'copilot-hooks', 'jenkins', 7] })).toEqual([
      'copilot-hooks',
      'claude-hooks',
    ]);
    expect(enabledConnectorIds({})).toEqual([]);
    expect(enabledConnectorIds({ connectors: 'claude-hooks' })).toEqual([]);
  });

  it('counts the legacy singular connector field as enabled', () => {
    expect(enabledConnectorIds({ connector: 'copilot-hooks' })).toEqual(['copilot-hooks']);
    expect(enabledConnectorIds({ connector: 'copilot-hooks', connectors: ['claude-hooks'] })).toEqual([
      'copilot-hooks',
      'claude-hooks',
    ]);
    expect(enabledConnectorIds({ connector: 'jenkins' })).toEqual([]);
  });
});

describe('unknownConnectorIds', () => {
  it('returns declared ids the catalogue does not hold, in declaration order, each once', () => {
    expect(unknownConnectorIds({ connectors: ['taiga', 'claude-hooks', 'jenkins', 'taiga', 7] })).toEqual([
      'taiga',
      'jenkins',
    ]);
  });

  it('returns nothing for known ids, a missing array, and the legacy singular field', () => {
    expect(unknownConnectorIds({ connectors: ['copilot-hooks', 'claude-hooks'] })).toEqual([]);
    expect(unknownConnectorIds({})).toEqual([]);
    expect(unknownConnectorIds({ connectors: 'taiga' })).toEqual([]);
    expect(unknownConnectorIds({ connector: 'taiga' })).toEqual([]);
  });
});

describe('connectorRoster', () => {
  it('marks enabled entries against the config', () => {
    const roster = connectorRoster({ connectors: ['claude-hooks'] });
    expect(roster.find((r) => r.id === 'claude-hooks')?.enabled).toBe(true);
    expect(roster.find((r) => r.id === 'copilot-hooks')?.enabled).toBe(false);
    expect(roster).toHaveLength(VENDOR_CONNECTORS.length);
  });
});

describe('enableConnector / disableConnector', () => {
  it('enables idempotently and refuses unknown ids naming the catalogue', () => {
    const first = enableConnector({}, 'claude-hooks');
    expect(first).toMatchObject({ ok: true, config: { connectors: ['claude-hooks'] } });
    const again = enableConnector(first.ok ? first.config : {}, 'claude-hooks');
    expect(again).toMatchObject({ ok: true, config: { connectors: ['claude-hooks'] } });
    const bad = enableConnector({}, 'jenkins');
    expect(bad.ok).toBe(false);
    expect(bad.ok === false && bad.reason).toContain('copilot-hooks');
  });

  it('disables an enabled id and no-ops an absent one, keeping other fields', () => {
    const off = disableConnector({ connectors: ['claude-hooks', 'copilot-hooks'], roles: { a: 'b' } }, 'claude-hooks');
    expect(off).toMatchObject({ ok: true, config: { connectors: ['copilot-hooks'], roles: { a: 'b' } } });
    expect(disableConnector({}, 'claude-hooks')).toMatchObject({ ok: true, config: { connectors: [] } });
  });

  it('removes one id the catalogue does not hold and keeps the others', () => {
    const off = disableConnector({ connectors: ['tsc', 'claude-hooks', 'taiga'] }, 'taiga');
    expect(off).toMatchObject({ ok: true, config: { connectors: ['claude-hooks', 'tsc'] } });
    const on = enableConnector({ connectors: ['eslint'] }, 'claude-hooks');
    expect(on).toMatchObject({ ok: true, config: { connectors: ['eslint', 'claude-hooks'] } });
  });

  it('clears the legacy field too, so a disabled host bridge stays disabled', () => {
    const off = disableConnector({ connector: 'copilot-hooks', root: '.paw' }, 'copilot-hooks');
    expect(off.ok).toBe(true);
    const next = off.ok ? off.config : {};
    expect(next.connector).toBeUndefined();
    expect(next.root).toBe('.paw');
    expect(enabledConnectorIds(next)).toEqual([]);
  });
});
