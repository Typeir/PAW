/**
 * Config Client Tests
 *
 * @fileoverview Transport for binding editor. Read models. Scream loud when read
 * fail. Write. Show every way write get refused — JSON reason from edit engine,
 * JSON body with no reason, plain-text refusal that no JSON at all.
 *
 * @module @paw/gui/test/unit/infrastructure/configClient
 */

import { describe, expect, it, vi } from 'vitest';
import {
  CONFIG_MODELS_URL,
  CONFIG_ROLES_URL,
  CONFIG_URL,
  CONNECTORS_URL,
  PROVIDERS_URL,
  createConfigClient,
} from '../../../src/infrastructure/configClient.js';
import type { FetchLike, ResponseLike } from '../../../src/infrastructure/snapshotSource.js';

/** Fetch that answer with fixed response. */
const respond = (response: Partial<ResponseLike> & { ok: boolean }): FetchLike =>
  vi.fn(async () => ({ status: response.ok ? 200 : 422, json: async () => ({}), ...response }));

describe('createConfigClient', () => {
  describe('models', () => {
    it('reads the declared model ids', async () => {
      const fetchFn = respond({ ok: true, json: async () => ({ models: ['fast', 'slow'], roles: {} }) });
      await expect(createConfigClient(fetchFn).models()).resolves.toEqual(['fast', 'slow']);
      expect(fetchFn).toHaveBeenCalledWith(CONFIG_URL);
    });

    it('reads an absent models field as empty', async () => {
      await expect(createConfigClient(respond({ ok: true, json: async () => ({}) })).models()).resolves.toEqual([]);
    });

    it('throws when the read fails', async () => {
      await expect(
        createConfigClient(respond({ ok: false, status: 500 })).models(),
      ).rejects.toThrow('responded 500');
    });
  });

  describe('bindings', () => {
    it('reads models and roles together, defaulting absent fields', async () => {
      const fetchFn = respond({
        ok: true,
        json: async () => ({ models: ['fast'], roles: { 'edit.apply': 'fast' } }),
      });
      await expect(createConfigClient(fetchFn).bindings()).resolves.toEqual({
        models: ['fast'],
        roles: { 'edit.apply': 'fast' },
      });
      await expect(
        createConfigClient(respond({ ok: true, json: async () => ({}) })).bindings(),
      ).resolves.toEqual({ models: [], roles: {} });
    });

    it('throws when the read fails', async () => {
      await expect(
        createConfigClient(respond({ ok: false, status: 502 })).bindings(),
      ).rejects.toThrow('responded 502');
    });
  });

  describe('providers', () => {
    it('reads the key-free roster', async () => {
      const fetchFn = respond({
        ok: true,
        json: async () => [{ name: 'deepseek', type: 'openai', baseUrl: 'https://x', keyChars: 5 }],
      });
      await expect(createConfigClient(fetchFn).providers()).resolves.toEqual([
        { name: 'deepseek', type: 'openai', baseUrl: 'https://x', keyChars: 5 },
      ]);
      expect(fetchFn).toHaveBeenCalledWith(PROVIDERS_URL);
    });

    it('throws when the read fails', async () => {
      await expect(
        createConfigClient(respond({ ok: false, status: 404 })).providers(),
      ).rejects.toThrow('responded 404');
    });
  });

  describe('bind', () => {
    it('PUTs the role and model and reports success', async () => {
      const fetchFn = respond({ ok: true });
      const res = await createConfigClient(fetchFn).bind('edit.apply', 'fast');
      expect(res).toEqual({ ok: true });
      expect(fetchFn).toHaveBeenCalledWith(CONFIG_ROLES_URL, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'edit.apply', model: 'fast' }),
      });
    });

    it('surfaces a JSON refusal reason from the edit engine', async () => {
      const res = await createConfigClient(
        respond({ ok: false, json: async () => ({ ok: false, reason: 'model "ghost" is not declared' }) }),
      ).bind('edit.apply', 'ghost');
      expect(res).toEqual({ ok: false, reason: 'model "ghost" is not declared' });
    });

    it('falls back to the status when a JSON refusal carries no reason', async () => {
      const res = await createConfigClient(
        respond({ ok: false, status: 422, json: async () => ({ ok: false }) }),
      ).bind('edit.apply', 'fast');
      expect(res).toEqual({ ok: false, reason: 'HTTP 422' });
    });

    it('falls back to the status when the refusal is plain text, not JSON', async () => {
      const res = await createConfigClient(
        respond({
          ok: false,
          status: 405,
          json: async () => {
            throw new SyntaxError('Unexpected token');
          },
        }),
      ).bind('edit.apply', 'fast');
      expect(res).toEqual({ ok: false, reason: 'HTTP 405' });
    });
  });

  describe('connectors', () => {
    it('reads the connector roster', async () => {
      const roster = [{ id: 'claude-hooks', kind: 'host', enabled: true }];
      const fetchFn = respond({ ok: true, json: async () => roster });
      await expect(createConfigClient(fetchFn).connectors()).resolves.toEqual(roster);
      expect(fetchFn).toHaveBeenCalledWith(CONNECTORS_URL);
    });

    it('throws when the read fails', async () => {
      await expect(
        createConfigClient(respond({ ok: false, status: 503 })).connectors(),
      ).rejects.toThrow('responded 503');
    });

    it('PUTs the id to enable and DELETEs it in the query to disable', async () => {
      const on = respond({ ok: true });
      await createConfigClient(on).setConnector('copilot-hooks', true);
      expect(on).toHaveBeenCalledWith(CONNECTORS_URL, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'copilot-hooks' }),
      });

      const off = respond({ ok: true });
      await createConfigClient(off).setConnector('copilot-hooks', false);
      expect(off).toHaveBeenCalledWith(`${CONNECTORS_URL}?id=copilot-hooks`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
      });
    });
  });

  describe('removeModel', () => {
    it('DELETEs the model, escaping it in the query, and returns the models written', async () => {
      const fetchFn = respond({ ok: true, json: async () => ({ ok: true, models: { fast: {}, slow: {} } }) });
      await expect(createConfigClient(fetchFn).removeModel('acme/large')).resolves.toEqual({
        ok: true,
        models: ['fast', 'slow'],
      });
      expect(fetchFn).toHaveBeenCalledWith(`${CONFIG_MODELS_URL}?id=acme%2Flarge`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
      });
    });

    it('returns the daemon refusal', async () => {
      const fetchFn = respond({
        ok: false,
        status: 422,
        json: async () => ({ ok: false, reason: 'model "fast" is bound to edit.apply' }),
      });
      await expect(createConfigClient(fetchFn).removeModel('fast')).resolves.toEqual({
        ok: false,
        reason: 'model "fast" is bound to edit.apply',
      });
    });
  });

  describe('unbind', () => {
    it('DELETEs the role, escaping it in the query', async () => {
      const fetchFn = respond({ ok: true });
      await createConfigClient(fetchFn).unbind('review.graze');
      expect(fetchFn).toHaveBeenCalledWith(`${CONFIG_ROLES_URL}?role=review.graze`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
      });
    });
  });
});
