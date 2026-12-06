// @ts-check
/**
 * PAW CLI — hook command
 *
 * @fileoverview `paw hook --copilot "tool.pre"`: client of resident daemon.
 * Name host (a flag) and event (its value) and pass both to `runHook`, which asks
 * pawd and writes its reply. With a current pawd up this is one process that loads
 * no TypeScript; otherwise the TypeScript CLI starts one first. No store, no gates,
 * no per-hook state; daemon holds all state.
 *
 * @module @paw/cli/infrastructure/commands/hookCommand
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { pawdEndpoint } from '@paw/daemon/endpoint';
import { failOpen, hookRequest, hookRoot, runHook } from '../../application/hook.js';
import { INSTALL_ID, cliArgs } from '../install.js';

/**
 * Run `hook` subcommand: client of resident daemon. Never exits non-zero.
 *
 * @param {string[]} rest - Words after `hook`.
 * @returns {Promise<number>} Always 0; decision, or do-nothing output after a failure, written to stdout as JSON.
 */
export async function runHookCommand(rest) {
  return failOpen(() => invokeHook(rest), {
    writeStdout: (out) => process.stdout.write(out),
    writeStderr: (out) => process.stderr.write(out),
  });
}

/**
 * Start the pawd of a repository through the TypeScript CLI. Runs at the root,
 * where tsx finds the `tsconfig.json` whose path aliases the gates use.
 *
 * @param {string} root - Repository root.
 * @returns {Promise<void>} Resolves once the CLI exits, whether or not pawd came up.
 */
async function startPawd(root) {
  const { spawn } = await import('node:child_process');
  await new Promise((done) => {
    spawn(process.execPath, cliArgs(['__ensure', root]), {
      cwd: root,
      stdio: 'ignore',
      windowsHide: true,
    })
      .on('error', done)
      .on('exit', done);
  });
}

/**
 * Parse the host and event, and bridge one hook.
 *
 * @param {string[]} rest - Words after `hook`.
 * @returns {Promise<number>} Exit code from {@link runHook}.
 * @throws {Error} When no host flag names the event.
 */
async function invokeHook(rest) {
  const { host, event } = hookRequest(rest);
  const root = resolve(hookRoot(host, process.cwd(), process.env.CLAUDE_PROJECT_DIR));
  const { socketPath, tokenPath } = pawdEndpoint(root);
  return runHook({
    host,
    event,
    socketPath,
    tokenPath,
    install: INSTALL_ID,
    start: () => startPawd(root),
    warn: (reason) => process.stderr.write(`paw hook: ${reason}\n`),
    io: { readStdin: () => text(process.stdin), writeStdout: (out) => process.stdout.write(out) },
  });
}
