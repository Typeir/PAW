/**
 * PAW Tool Output
 *
 * @fileoverview Parsers for the output formats a tool gate can name: `eslint`
 * for `eslint --format json`, `tsc` for `tsc --pretty false`.
 *
 * @module @paw/core/domain/toolOutput
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { GateFinding, GateTool, ToolParser } from './gate.js';

/**
 * ESLint's severity number for a warning.
 */
const ESLINT_WARNING = 1;

/**
 * One diagnostic line of `tsc --pretty false`.
 */
const TSC_LINE = /^(.+?)\((\d+),\d+\):\s+error\s+(TS\d+):\s+(.*)$/;

/**
 * One file of ESLint's JSON report, as far as it is read.
 *
 * @interface EslintFile
 * @property {string} filePath - Absolute path.
 * @property {readonly EslintMessage[]} messages - Findings on the file.
 */
interface EslintFile {
  readonly filePath: string;
  readonly messages: readonly EslintMessage[];
}

/**
 * One ESLint message, as far as it is read.
 *
 * @interface EslintMessage
 * @property {string | null} ruleId - Rule, null for a parse error.
 * @property {number} severity - 1 for a warning, 2 for an error.
 * @property {string} message - Text.
 * @property {number} [line] - 1-based line.
 */
interface EslintMessage {
  readonly ruleId: string | null;
  readonly severity: number;
  readonly message: string;
  readonly line?: number;
}

/**
 * Findings in `eslint --format json` output. A warning keeps severity
 * `warning`; an error takes the severity of the gate. Throws when the output is
 * not ESLint's JSON report.
 *
 * @param {string} stdout - ESLint output.
 * @returns {GateFinding[]} One finding per message.
 */
export function parseEslintJson(stdout: string): GateFinding[] {
  const files = JSON.parse(stdout) as readonly EslintFile[];
  if (!Array.isArray(files)) {
    throw new Error('output is not an ESLint JSON report');
  }
  return (files as readonly EslintFile[]).flatMap((file) =>
    file.messages.map((found) => ({
      file: file.filePath,
      ...(found.line === undefined ? {} : { line: found.line }),
      rule: `eslint/${found.ruleId ?? 'parse'}`,
      message: found.message,
      ...(found.severity === ESLINT_WARNING ? { severity: 'warning' as const } : {}),
    })),
  );
}

/**
 * Findings in `tsc --pretty false` output. Lines that are no diagnostic of a
 * file are skipped.
 *
 * @param {string} stdout - Compiler output.
 * @returns {GateFinding[]} One finding per diagnostic line.
 */
export function parseTscOutput(stdout: string): GateFinding[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => TSC_LINE.exec(line.trim()))
    .filter((match) => match !== null)
    .map(([, file, line, code, message]) => ({
      file,
      line: Number(line),
      rule: `tsc/${code}`,
      message,
    }));
}

/**
 * Built-in parsers by format name.
 */
const PARSERS: Readonly<Record<'eslint' | 'tsc', ToolParser>> = {
  eslint: parseEslintJson,
  tsc: parseTscOutput,
};

/**
 * Parser of a tool gate's output.
 *
 * @param {GateTool['output']} output - Format name or parser.
 * @returns {ToolParser} The parser; throws on an unknown format name.
 */
export function toolParser(output: GateTool['output']): ToolParser {
  if (typeof output === 'function') {
    return output;
  }
  if (!Object.hasOwn(PARSERS, output)) {
    throw new Error(
      `unknown tool output "${output}"; use ${Object.keys(PARSERS).join(', ')}, or a function`,
    );
  }
  return PARSERS[output];
}
