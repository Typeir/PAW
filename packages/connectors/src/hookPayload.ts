/**
 * PAW Hook Payload Readers
 *
 * @fileoverview Field readers every hook connector share. Hosts name the same
 * things differently and in both casings; these read them. A tool may name
 * several files: in nested edits, in lists, or in the header lines of a patch,
 * which some hosts send as a bare string instead of arguments. Command text feeds
 * {@link envMatch} only, never `targetPaths`, so a shell word is never taken
 * for a file the enforcement loop tracks.
 *
 * @module @paw/connectors/hookPayload
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { isEnvFile } from '@paw/core';

/**
 * Payload keys that carry tool arguments, in every host casing.
 */
const ARG_SOURCES = ['toolInput', 'tool_input', 'toolArgs'] as const;

/**
 * Argument keys that carry one file path, at any depth.
 */
const PATH_KEYS: ReadonlySet<string> = new Set([
  'path',
  'filePath',
  'file_path',
  'dirPath',
  'notebookPath',
  'notebook_path',
  'oldPath',
  'old_path',
  'newPath',
  'new_path',
]);

/**
 * Argument keys that carry a list of file paths.
 */
const PATH_LIST_KEYS: ReadonlySet<string> = new Set(['paths', 'files', 'filePaths', 'file_paths']);

/**
 * Argument keys that carry patch text.
 */
const PATCH_KEYS: ReadonlySet<string> = new Set(['input', 'patch']);

/**
 * Patch header line that names a file: added, updated, deleted, or renamed to.
 */
const PATCH_FILE = /^[ \t]*\*\*\* (?:(?:Add|Update|Delete) File|Move to):[ \t]*(.*\S)/gm;

/**
 * Scheme of a file URI.
 */
const FILE_SCHEME = 'file://';

/**
 * Argument keys that carry shell command text.
 */
const COMMAND_KEYS = ['command'] as const;

/**
 * Shell word separators and redirection characters.
 */
const SHELL_SPLIT = /[\s;|&<>()]+/;

/**
 * Coerce value to non-empty string, or null.
 *
 * @param {unknown} v - Value.
 * @returns {string | null} The string, or null.
 */
export function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/**
 * Parse tool-args source, object or JSON string. Malformed input yield null;
 * caller treat null as "no arguments here".
 *
 * @param {unknown} src - Source value.
 * @returns {Record<string, unknown> | null} Parsed record, or null.
 */
export function asArgs(src: unknown): Record<string, unknown> | null {
  if (typeof src === 'string') {
    try {
      return JSON.parse(src) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  if (typeof src === 'object' && src !== null) {
    return src as Record<string, unknown>;
  }
  return null;
}

/**
 * Every tool-argument record the payload carry.
 *
 * @param {Record<string, unknown>} raw - The hook payload.
 * @returns {Record<string, unknown>[]} Parsed argument records.
 */
function argRecords(raw: Record<string, unknown>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const source of ARG_SOURCES) {
    const args = asArgs(raw[source]);
    if (args !== null) {
      out.push(args);
    }
  }
  return out;
}

/**
 * Path with forward slashes.
 *
 * @param {string} path - Path in either slash style.
 * @returns {string} Path with forward slashes.
 */
function normalise(path: string): string {
  return path.replace(/\\/g, '/');
}

/**
 * Decode percent escapes.
 *
 * @param {string} text - URI text.
 * @returns {string} Decoded text, or the text itself when an escape is malformed.
 */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * Path a file URI names.
 *
 * @param {string} uri - URI text.
 * @returns {string[]} The path; empty for another scheme.
 */
function uriPath(uri: string): string[] {
  return uri.startsWith(FILE_SCHEME)
    ? [decoded(uri.slice(FILE_SCHEME.length)).replace(/^\/(?=[A-Za-z]:)/, '')]
    : [];
}

/**
 * Files a patch names in its header lines.
 *
 * @param {string} text - Patch text.
 * @returns {string[]} The paths, rename targets included; empty when the text is no patch.
 */
function patchPaths(text: string): string[] {
  return [...text.matchAll(PATCH_FILE)].map((match) => match[1]);
}

/**
 * Paths one argument string carries under its key.
 *
 * @param {string} key - Argument key.
 * @param {string} value - Argument value.
 * @returns {string[]} The paths; empty for a key that carries none.
 */
function pathsOfField(key: string, value: string): string[] {
  if (PATCH_KEYS.has(key)) {
    return patchPaths(value);
  }
  if (key === 'uri') {
    return uriPath(value);
  }
  return PATH_KEYS.has(key) || PATH_LIST_KEYS.has(key) ? [value] : [];
}

/**
 * Collect the paths of an argument value, nested objects and lists included.
 *
 * @param {string} key - Key the value stands under; list items keep their list's key.
 * @param {unknown} value - Argument value.
 * @returns {string[]} The paths as given.
 */
function collectPaths(key: string, value: unknown): string[] {
  if (typeof value === 'string') {
    return pathsOfField(key, value);
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectPaths(key, item));
  }
  return typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([name, field]) => collectPaths(name, field))
    : [];
}

/**
 * Extract file paths the payload reference, normalised and deduped.
 *
 * @param {Record<string, unknown>} raw - The hook payload.
 * @returns {string[]} The referenced paths.
 */
export function extractPaths(raw: Record<string, unknown>): string[] {
  const paths = ARG_SOURCES.flatMap((source) => {
    const value = raw[source];
    return collectPaths('patch', asArgs(value) ?? value);
  });
  return [...new Set(paths.map(normalise))];
}

/**
 * Extract shell command text the payload carry.
 *
 * @param {Record<string, unknown>} raw - The hook payload.
 * @returns {string[]} The command strings.
 */
export function extractCommands(raw: Record<string, unknown>): string[] {
  const commands: string[] = [];
  for (const args of argRecords(raw)) {
    for (const key of COMMAND_KEYS) {
      const value = args[key];
      if (typeof value === 'string') {
        commands.push(value);
      }
    }
  }
  return commands;
}

/**
 * Path-like words of a shell command: split on separators, drop wrapping
 * quotes, normalise slashes.
 *
 * @param {string} command - Command text.
 * @returns {string[]} Candidate paths.
 */
function commandWords(command: string): string[] {
  return command
    .split(SHELL_SPLIT)
    .map((word) => normalise(word.replace(/^['"]+/, '').replace(/['"]+$/, '')))
    .filter((word) => word.length > 0);
}

/**
 * First environment file the tool reach, by path or by shell word, or null.
 * Callers make an enforcement decision on the returned path.
 *
 * @param {readonly string[]} paths - Candidate paths.
 * @param {readonly string[]} [commands] - Shell command text the tool run.
 * @returns {string | null} The matching path, or null.
 */
export function envMatch(
  paths: readonly string[],
  commands: readonly string[] = [],
): string | null {
  const direct = paths.find(isEnvFile);
  if (direct !== undefined) {
    return direct;
  }
  for (const command of commands) {
    const word = commandWords(command).find(isEnvFile);
    if (word !== undefined) {
      return word;
    }
  }
  return null;
}

/**
 * Session id from either casing.
 *
 * @param {Record<string, unknown>} raw - The hook payload.
 * @returns {string | null} The session id, or null.
 */
export function sessionId(raw: Record<string, unknown>): string | null {
  return str(raw.session_id) ?? str(raw.sessionId);
}

/**
 * Tool name from either casing.
 *
 * @param {Record<string, unknown>} raw - The hook payload.
 * @returns {string} The tool name, or empty string.
 */
export function toolName(raw: Record<string, unknown>): string {
  return str(raw.tool_name) ?? str(raw.toolName) ?? '';
}
