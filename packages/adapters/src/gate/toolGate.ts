/**
 * PAW Tool Gate
 *
 * @fileoverview Makes a runnable gate of a {@link ToolGate}. The tool runs at
 * the project root without a shell, so a file name cannot become a command. An
 * npm tool runs as its own JS entry under node: node refuses to start a Windows
 * `.cmd` shim without a shell. A tool that does not start, times out, prints
 * something else, or fails without a finding throws.
 *
 * @module @paw/adapters/gate/toolGate
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  toProjectRelative,
  toolParser,
  type GateFinding,
  type GateTool,
  type ProcessResult,
  type QualityGate,
  type ToolGate,
} from '@paw/core';
import { createNodeProcess } from '../process/nodeProcess.js';

/**
 * Most characters of a failed tool's output in the error.
 */
const MAX_OUTPUT = 200;

/**
 * Program and leading arguments that start a tool.
 *
 * @param {string} rootDir - Absolute project root.
 * @param {GateTool} tool - The tool.
 * @returns {Promise<readonly [string, ...string[]]>} Program, then its first arguments; rejects when the package is missing or ships no such command.
 */
async function launcher(
  rootDir: string,
  tool: GateTool,
): Promise<readonly [string, ...string[]]> {
  if (tool.package === undefined) {
    return [tool.bin];
  }
  const home = path.join(rootDir, 'node_modules', tool.package);
  const { bin } = JSON.parse(await readFile(path.join(home, 'package.json'), 'utf8')) as {
    bin?: string | Readonly<Record<string, string>>;
  };
  const entry = typeof bin === 'string' ? bin : bin?.[tool.bin];
  if (entry === undefined) {
    throw new Error(`package ${tool.package} ships no command "${tool.bin}"`);
  }
  return [process.execPath, path.join(home, entry)];
}

/**
 * Findings of a finished tool. An exit code other than 0 without any finding is
 * a failure of the tool.
 *
 * @param {GateTool} tool - The tool.
 * @param {ProcessResult} run - Its output and exit code.
 * @returns {GateFinding[]} Findings as the tool located them.
 */
function findingsOf(tool: GateTool, run: ProcessResult): GateFinding[] {
  const said = (run.stderr.trim() || run.stdout.trim()).slice(0, MAX_OUTPUT);
  const failure = `${tool.bin} exited with ${run.code}: ${said}`;
  let findings: GateFinding[];
  try {
    findings = toolParser(tool.output)(run.stdout);
  } catch (err: unknown) {
    throw new Error(`${failure} (${String(err)})`);
  }
  if (run.code !== 0 && findings.length === 0) {
    throw new Error(failure);
  }
  return findings;
}

/**
 * Make a runnable gate of a tool gate.
 *
 * @param {ToolGate} gate - Declared gate.
 * @param {number} timeoutMs - Time limit of the tool in milliseconds.
 * @returns {QualityGate} Gate whose `check` runs the tool; without a target file it runs nothing and passes.
 */
export function runnableToolGate(gate: ToolGate, timeoutMs: number): QualityGate {
  const { tool, ...declaration } = gate;
  return {
    ...declaration,
    async check({ rootDir, targetFiles }) {
      const files = await targetFiles(gate.appliesTo);
      const given = new Set(files);
      let findings: GateFinding[] = [];
      if (files.length > 0) {
        const [program, ...first] = await launcher(rootDir, tool);
        const run = await createNodeProcess().run(program, [...first, ...tool.args(files)], {
          cwd: rootDir,
          timeoutMs,
        });
        findings = findingsOf(tool, run)
          .map((found) => ({
            ...found,
            file: toProjectRelative(rootDir, found.file).replace(/^\.\//, ''),
          }))
          .filter((found) => given.has(found.file));
      }
      return {
        gate: gate.id,
        passed: findings.length === 0,
        severity: gate.severity,
        findings,
        stats: { filesChecked: files.length, findingsCount: findings.length, durationMs: 0 },
      };
    },
  };
}
