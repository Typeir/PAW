/**
 * PAW Legacy Layout
 *
 * @fileoverview Plan removal of files the pre-5.0 `paw sync` copied into
 * `.paw/`, and of config keys no current code reads. Match by exact generated
 * name; every other file is kept. Pure: return a plan, remove nothing.
 *
 * @module @paw/core/domain/legacyLayout
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { dropConfigKeys } from './initConfig.js';

/**
 * Host hook config the pre-5.0 sync generated, relative to repo root.
 */
export const LEGACY_HOST_CONFIG = '.github/hooks/hooks.json';

/**
 * Single generated files, relative to repo root.
 */
export const LEGACY_FILES = [
  '.paw/gateContext.ts',
  '.paw/gateWrapper.ts',
  '.paw/sdk-session.ts',
] as const;

/**
 * Copy of sql.js the compiled hooks load, relative to repo root.
 */
const SQL_JS = '.paw/node_modules/sql.js';

/**
 * Directories a prune lists recursively, relative to repo root. `.paw/plugins`
 * holds repo-authored files only and is listed to report them.
 */
export const LEGACY_TREES = ['.paw/hooks', SQL_JS, '.paw/plugins'] as const;

/**
 * Directories a prune removes when empty, children before parents.
 */
const LEGACY_DIRS = [
  '.paw/hooks/_lib',
  '.paw/hooks',
  '.paw/node_modules/sql.js/dist',
  '.paw/node_modules/sql.js',
  '.paw/node_modules',
] as const;

/**
 * Config keys only the pre-5.0 gate runner read.
 */
const LEGACY_KEYS = ['runners'] as const;

/**
 * Generated files inside {@link LEGACY_TREES}: compiled hooks, their shared
 * chunks, and the sql.js files the sync copied.
 */
const HOOK_RUNTIME = [
  /^\.paw\/hooks\/(?:preToolUse|postToolUse|userPromptSubmitted|sessionEndHealth|sessionEndMemorySave|sessionEndMissingTests)\.mjs$/,
  /^\.paw\/hooks\/_lib\/chunk-[A-Z0-9]+\.mjs$/,
  /^\.paw\/node_modules\/sql\.js\/(?:package\.json|dist\/sql-wasm[^/]*)$/,
] as const;

/**
 * What a prune reads from the repo before it plans.
 *
 * @interface LegacyState
 * @property {readonly string[]} files - Existing {@link LEGACY_FILES} and files under {@link LEGACY_TREES}, relative to repo root, `/`-separated.
 * @property {string} config - `.paw/config.json` text; empty when absent.
 * @property {string} hostConfig - {@link LEGACY_HOST_CONFIG} text; empty when absent.
 */
export interface LegacyState {
  readonly files: readonly string[];
  readonly config: string;
  readonly hostConfig: string;
}

/**
 * File a prune leaves in place.
 *
 * @interface KeptFile
 * @property {string} path - Path relative to repo root.
 * @property {string} reason - Why it stays.
 */
export interface KeptFile {
  readonly path: string;
  readonly reason: string;
}

/**
 * What a prune does to a repo.
 *
 * @interface PrunePlan
 * @property {readonly string[]} removes - Files to delete, relative to repo root.
 * @property {readonly string[]} emptyDirs - Directories to delete when empty, in order.
 * @property {readonly KeptFile[]} kept - Files under the legacy directories that stay.
 * @property {readonly string[]} droppedKeys - Keys to drop from `.paw/config.json`.
 * @property {string | null} config - New `.paw/config.json` text, or null when no key is dropped.
 */
export interface PrunePlan {
  readonly removes: readonly string[];
  readonly emptyDirs: readonly string[];
  readonly kept: readonly KeptFile[];
  readonly droppedKeys: readonly string[];
  readonly config: string | null;
}

/**
 * Whether a file has a name the pre-5.0 sync generated.
 *
 * @param {string} path - Path relative to repo root.
 * @returns {boolean} True for a compiled hook, a shared chunk, or a copied sql.js file.
 */
function isHookRuntime(path: string): boolean {
  return HOOK_RUNTIME.some((pattern) => pattern.test(path));
}

/**
 * Why a file stays, or null when the prune removes it.
 *
 * @param {string} path - Path relative to repo root.
 * @param {boolean} hooksInUse - The host config still runs `.paw/hooks/` files.
 * @returns {string | null} Reason to keep, or null to remove.
 */
function keepReason(path: string, hooksInUse: boolean): string | null {
  if ((LEGACY_FILES as readonly string[]).includes(path)) {
    return null;
  }
  if (path.startsWith('.paw/plugins/')) {
    return 'PAW loads no plugins; not written by PAW, delete it by hand';
  }
  if (!isHookRuntime(path)) {
    return 'not written by PAW';
  }
  return hooksInUse
    ? `${LEGACY_HOST_CONFIG} still runs .paw/hooks; point it at paw hook, then run paw sync`
    : null;
}

/**
 * Plan the removal of pre-5.0 leftovers. A sql.js directory holding any file the
 * sync did not copy is a separate install and is left whole, unreported.
 *
 * @param {LegacyState} state - What the repo holds.
 * @returns {PrunePlan} Files, directories and config keys to remove, and files kept.
 * @throws {Error} When the config is present but not a JSON object.
 */
export function planPrune(state: LegacyState): PrunePlan {
  const hooksInUse = /\.paw[\\/]+hooks[\\/]/.test(state.hostConfig);
  const inSqlJs = (path: string): boolean => path.startsWith(`${SQL_JS}/`);
  const foreignSqlJs = state.files.some((path) => inSqlJs(path) && !isHookRuntime(path));
  const removes: string[] = [];
  const kept: KeptFile[] = [];
  for (const path of state.files.filter((file) => !(foreignSqlJs && inSqlJs(file)))) {
    const reason = keepReason(path, hooksInUse);
    if (reason === null) {
      removes.push(path);
    } else {
      kept.push({ path, reason });
    }
  }
  const { dropped, content } = dropConfigKeys(state.config, LEGACY_KEYS);
  return {
    removes,
    emptyDirs: LEGACY_DIRS,
    kept,
    droppedKeys: dropped,
    config: dropped.length === 0 ? null : content,
  };
}
