/**
 * PAW Tool Output Tests
 *
 * @fileoverview Cover both built-in parsers, ESLint severities, output that is
 * no report, and the choice of a parser by name or function.
 *
 * @module @paw/core/test/domain/toolOutput
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import type { GateTool } from '../../src/index.js';
import { parseEslintJson, parseTscOutput, toolParser } from '../../src/domain/toolOutput.js';

describe('parseEslintJson', () => {
  it('reads one finding per message and marks warnings', () => {
    const out = JSON.stringify([
      {
        filePath: 'C:\\repo\\src\\a.ts',
        messages: [
          { ruleId: 'no-debugger', severity: 2, line: 3, message: 'no' },
          { ruleId: 'no-console', severity: 1, line: 4, message: 'meh' },
          { ruleId: null, severity: 2, message: 'Parsing error' },
        ],
      },
      { filePath: 'C:\\repo\\src\\b.ts', messages: [] },
    ]);
    const file = 'C:\\repo\\src\\a.ts';
    expect(parseEslintJson(out)).toEqual([
      { file, line: 3, rule: 'eslint/no-debugger', message: 'no' },
      { file, line: 4, rule: 'eslint/no-console', message: 'meh', severity: 'warning' },
      { file, rule: 'eslint/parse', message: 'Parsing error' },
    ]);
  });

  it('throws on output that is no report', () => {
    expect(() => parseEslintJson('eslint exploded')).toThrow();
    expect(() => parseEslintJson('')).toThrow();
    expect(() => parseEslintJson('{"not":"an array"}')).toThrow('not an ESLint JSON report');
  });
});

describe('parseTscOutput', () => {
  it('reads diagnostics and skips everything else', () => {
    const out = [
      "src/lib/a.ts(42,7): error TS1005: ':' expected.",
      'npm notice noise',
      "error TS5057: Cannot find a tsconfig.json file at the specified directory: 'x'.",
      '',
    ].join('\r\n');
    expect(parseTscOutput(out)).toEqual([
      { file: 'src/lib/a.ts', line: 42, rule: 'tsc/TS1005', message: "':' expected." },
    ]);
    expect(parseTscOutput('')).toEqual([]);
  });
});

describe('toolParser', () => {
  it('finds a built-in parser and passes a function through', () => {
    const own = (): [] => [];
    expect(toolParser('eslint')).toBe(parseEslintJson);
    expect(toolParser('tsc')).toBe(parseTscOutput);
    expect(toolParser(own)).toBe(own);
  });

  it('names the formats when the name is unknown', () => {
    expect(() => toolParser('biome' as GateTool['output'])).toThrow(
      'unknown tool output "biome"; use eslint, tsc, or a function',
    );
  });
});
