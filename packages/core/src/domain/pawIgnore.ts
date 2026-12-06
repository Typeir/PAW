/**
 * PAW Ignore File
 *
 * @fileoverview Match repo paths against a `.pawignore` and the built-in skips.
 * One glob per line; blank lines and lines starting with `#` are skipped. A line
 * that matches a directory covers everything below it, so `dir`, `dir/` and
 * `dir/*` all cover nested files. A line with no inner `/` matches at any depth;
 * any other line is anchored at the repo root. `*` and `?` stop at `/`; `**`
 * does not. Matching is case-sensitive. Negation (`!`) is not supported.
 *
 * @module @paw/core/domain/pawIgnore
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

/**
 * Ignore file name, at the repo root.
 */
export const PAW_IGNORE_FILE = '.pawignore';

/**
 * Patterns every repo skips, with or without a `.pawignore`.
 */
const BUILT_IN = ['.paw', '.git', 'node_modules', 'dist', 'coverage', '.next'] as const;

/**
 * Glob tokens, longest first, and the pattern each one compiles to.
 */
const GLOB_TOKENS: Readonly<Record<string, string>> = {
  '**/': '(?:.*/)?',
  '**': '.*',
  '*': '[^/]*',
  '?': '[^/]',
};

/**
 * Compile one ignore line.
 *
 * @param {string} line - Trimmed, non-comment line.
 * @returns {RegExp | null} Matcher for `/`-separated repo paths, or null when the line names nothing.
 */
function compileLine(line: string): RegExp | null {
  const body = line.replace(/^\/+|\/+$/g, '');
  if (body === '') {
    return null;
  }
  const anchored = line.startsWith('/') || body.includes('/');
  const source = body.replace(
    /\*\*\/|\*\*|[*?]|[.+^${}()|[\]\\]/g,
    (token) => GLOB_TOKENS[token] ?? `\\${token}`,
  );
  return new RegExp(`${anchored ? '^' : '(?:^|/)'}${source}(?:/|$)`);
}

/**
 * Build the path test for a repo's ignore file.
 *
 * @param {string} text - `.pawignore` text; empty when the file does not exist.
 * @returns {(path: string) => boolean} True when a repo-relative path is ignored; a path with a `..` segment never is.
 */
export function pawIgnoreMatcher(text: string): (path: string) => boolean {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  const patterns = [...BUILT_IN, ...lines]
    .map(compileLine)
    .filter((pattern) => pattern !== null);
  return (path) => {
    const norm = path.replace(/\\/g, '/');
    return !norm.split('/').includes('..') && patterns.some((pattern) => pattern.test(norm));
  };
}
