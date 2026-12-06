/**
 * PAW Line File
 *
 * @fileoverview Edits to newline-separated files where each line is an entry,
 * such as `.gitignore` and `.git/info/exclude`.
 *
 * @module @paw/core/domain/lineFile
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

/**
 * File text with each line present once; existing text kept in place, missing lines appended.
 * A line matches with either line ending; appended lines use the ending of the text.
 *
 * @param {string} text - Current file text; empty when the file does not exist.
 * @param {readonly string[]} lines - Lines that must be present, without newlines.
 * @returns {string} New file text; the input unchanged when no line is missing.
 */
export function withLines(text: string, lines: readonly string[]): string {
  const present = new Set(text.split(/\r?\n/));
  const missing = lines.filter((line) => !present.has(line));
  if (missing.length === 0) {
    return text;
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const base = text === '' || text.endsWith('\n') ? text : `${text}${eol}`;
  return `${base}${missing.join(eol)}${eol}`;
}
