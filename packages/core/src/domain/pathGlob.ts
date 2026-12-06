/**
 * PAW Path Globs
 *
 * @fileoverview The glob rules `.pawignore` and `protectedPaths` share. A glob
 * that matches a directory covers everything below it, so `dir`, `dir/` and
 * `dir/*` all cover nested files. A glob with no inner `/` matches at any depth;
 * any other glob is anchored at the repo root. `*` and `?` stop at `/`; `**`
 * does not. Negation (`!`) is not supported.
 *
 * @module @paw/core/domain/pathGlob
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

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
 * Compile one glob.
 *
 * @param {string} glob - Trimmed glob.
 * @param {string} flags - Regular expression flags.
 * @returns {RegExp | null} Matcher for `/`-separated repo paths, or null when the glob names nothing.
 */
function compileGlob(glob: string, flags: string): RegExp | null {
  const body = glob.replace(/^\/+|\/+$/g, '');
  if (body === '') {
    return null;
  }
  const anchored = glob.startsWith('/') || body.includes('/');
  const source = body.replace(
    /\*\*\/|\*\*|[*?]|[.+^${}()|[\]\\]/g,
    (token) => GLOB_TOKENS[token] ?? `\\${token}`,
  );
  return new RegExp(`${anchored ? '^' : '(?:^|/)'}${source}(?:/|$)`, flags);
}

/**
 * Build the path test of a glob list.
 *
 * @param {readonly string[]} globs - Trimmed globs.
 * @param {boolean} [ignoreCase] - Match without regard to case; default false.
 * @returns {(path: string) => boolean} True when a glob matches a repo-relative path; a path with a `..` segment never matches.
 */
export function pathGlobMatcher(
  globs: readonly string[],
  ignoreCase = false,
): (path: string) => boolean {
  const patterns = globs
    .map((glob) => compileGlob(glob, ignoreCase ? 'i' : ''))
    .filter((pattern) => pattern !== null);
  return (path) => {
    const norm = path.replace(/\\/g, '/');
    return !norm.split('/').includes('..') && patterns.some((pattern) => pattern.test(norm));
  };
}
