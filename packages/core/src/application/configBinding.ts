/**
 * PAW Config Binding Edits
 *
 * @fileoverview Pure transform over repo config document. Add or remove model, bind role to one, or clear binding. Each return new document or reason refuse; no I/O; file owner apply result. Validation match {@link buildRegistry}: role must be one PAW declare, and binding model must already declare.
 *
 * @module @paw/core/application/configBinding
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { ConfigDocument } from '../domain/config.js';
import {
  VENDOR_CONNECTORS,
  enabledConnectorIds,
  unknownConnectorIds,
} from '../domain/connectors.js';
import type { CostClass, ModelCapabilities } from '../domain/role.js';
import { BUILTIN_ROLES } from './builtinRoles.js';

/**
 * Outcome of edit: next document, or reason why not allowed.
 */
export type ConfigEdit =
  | { readonly ok: true; readonly config: ConfigDocument }
  | { readonly ok: false; readonly reason: string };

const ROLE_IDS: ReadonlySet<string> = new Set(BUILTIN_ROLES.map((role) => role.id));
const COST_CLASSES: ReadonlySet<string> = new Set<CostClass>([
  'trivial',
  'cheap',
  'standard',
  'premium',
]);

/**
 * Whether value be plain object.
 *
 * @param {unknown} value - Value.
 * @returns {boolean} True for non-null, non-array object.
 */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate value as model capabilities, or say why it not.
 *
 * @param {unknown} value - Candidate capabilities.
 * @returns {{ ok: true; capabilities: ModelCapabilities } | { ok: false; reason: string }} Parse.
 */
export function parseCapabilities(
  value: unknown,
): { ok: true; capabilities: ModelCapabilities } | { ok: false; reason: string } {
  if (!isObject(value)) {
    return { ok: false, reason: 'capabilities must be an object' };
  }
  const numbers = ['contextTokens', 'maxOutputTokens'] as const;
  for (const key of numbers) {
    const n = value[key];
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) {
      return { ok: false, reason: `${key} must be a positive number` };
    }
  }
  const booleans = ['tools', 'structuredOutput', 'reasoning', 'vision'] as const;
  for (const key of booleans) {
    if (typeof value[key] !== 'boolean') {
      return { ok: false, reason: `${key} must be a boolean` };
    }
  }
  if (typeof value.costClass !== 'string' || !COST_CLASSES.has(value.costClass)) {
    return { ok: false, reason: `costClass must be one of ${[...COST_CLASSES].join(', ')}` };
  }
  return {
    ok: true,
    capabilities: {
      contextTokens: value.contextTokens as number,
      maxOutputTokens: value.maxOutputTokens as number,
      tools: value.tools as boolean,
      structuredOutput: value.structuredOutput as boolean,
      reasoning: value.reasoning as boolean,
      vision: value.vision as boolean,
      costClass: value.costClass as CostClass,
    },
  };
}

/**
 * Declare model, or replace existing declaration of same id.
 *
 * @param {ConfigDocument} config - Current document.
 * @param {string} id - Model id.
 * @param {ModelCapabilities} capabilities - Capabilities.
 * @returns {ConfigEdit} Next document, or refusal.
 */
export function declareModel(
  config: ConfigDocument,
  id: string,
  capabilities: ModelCapabilities,
): ConfigEdit {
  if (id.trim() === '') {
    return { ok: false, reason: 'a model id is required' };
  }
  return { ok: true, config: { ...config, models: { ...config.models, [id]: capabilities } } };
}

/**
 * Bind role to declared model.
 *
 * @param {ConfigDocument} config - Current document.
 * @param {string} roleId - Role to bind.
 * @param {string} modelId - Model to bind it to.
 * @returns {ConfigEdit} Next document, or refusal.
 */
export function setBinding(config: ConfigDocument, roleId: string, modelId: string): ConfigEdit {
  if (!ROLE_IDS.has(roleId)) {
    return { ok: false, reason: `unknown role "${roleId}"` };
  }
  if (config.models?.[modelId] === undefined) {
    return { ok: false, reason: `model "${modelId}" is not declared` };
  }
  return { ok: true, config: { ...config, roles: { ...config.roles, [roleId]: modelId } } };
}

/**
 * Enable a catalogued connector. An unknown id is refused; unknown ids already
 * declared stay. Idempotent.
 *
 * @param {ConfigDocument} config - The config document.
 * @param {string} id - Connector id.
 * @returns {ConfigEdit} New config, or refusal.
 */
export function enableConnector(config: ConfigDocument, id: string): ConfigEdit {
  const entry = VENDOR_CONNECTORS.find((connector) => connector.id === id);
  if (entry === undefined) {
    return {
      ok: false,
      reason: `unknown connector "${id}"; known: ${VENDOR_CONNECTORS.map((c) => c.id).join(', ')}`,
    };
  }
  const declared = [...enabledConnectorIds(config), ...unknownConnectorIds(config)];
  return { ok: true, config: { ...config, connectors: [...new Set([...declared, id])] } };
}

/**
 * Disable a connector, catalogued or not; every other declared id stays.
 * Disabling one that is not declared is a no-op edit. A
 * host bridge named only by the legacy singular `connector` field is cleared
 * from that field too, or it would come straight back on the next read.
 *
 * @param {ConfigDocument} config - The config document.
 * @param {string} id - Connector id.
 * @returns {ConfigEdit} New config.
 */
export function disableConnector(config: ConfigDocument, id: string): ConfigEdit {
  const next: ConfigDocument = {
    ...config,
    connectors: [...enabledConnectorIds(config), ...unknownConnectorIds(config)].filter(
      (cid) => cid !== id,
    ),
  };
  if (config.connector === id) {
    const { connector: _dropped, ...rest } = next;
    return { ok: true, config: rest };
  }
  return { ok: true, config: next };
}

/**
 * Remove a declared model. Refused while any role is bound to it.
 *
 * @param {ConfigDocument} config - Current document.
 * @param {string} id - Model to remove.
 * @returns {ConfigEdit} Next document, or refusal when the model is not declared or still bound.
 */
export function removeModel(config: ConfigDocument, id: string): ConfigEdit {
  if (config.models?.[id] === undefined) {
    return { ok: false, reason: `model "${id}" is not declared` };
  }
  const bound = Object.entries(config.roles ?? {})
    .filter(([, modelId]) => modelId === id)
    .map(([roleId]) => roleId);
  if (bound.length > 0) {
    return {
      ok: false,
      reason: `model "${id}" is bound to ${bound.join(', ')}; unbind with ${bound.map((r) => `paw config unbind ${r}`).join(' && ')}`,
    };
  }
  const models = { ...config.models };
  delete models[id];
  return { ok: true, config: { ...config, models } };
}

/**
 * Clear role binding, leave it unbound. A bound role PAW no longer declares can
 * still be cleared.
 *
 * @param {ConfigDocument} config - Current document.
 * @param {string} roleId - Role to unbind.
 * @returns {ConfigEdit} Next document, or refusal when the role is neither declared nor bound.
 */
export function clearBinding(config: ConfigDocument, roleId: string): ConfigEdit {
  if (!ROLE_IDS.has(roleId) && config.roles?.[roleId] === undefined) {
    return { ok: false, reason: `unknown role "${roleId}"` };
  }
  const roles = { ...config.roles };
  delete roles[roleId];
  return { ok: true, config: { ...config, roles } };
}
