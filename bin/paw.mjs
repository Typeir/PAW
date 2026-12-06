#!/usr/bin/env node
/**
 * PAW CLI launcher
 *
 * @fileoverview Runs the V1 CLI (`packages/cli`). `paw hook` runs in this process
 * as plain JavaScript, because a host calls it on every tool call; every other
 * command runs under tsx in a child process. `paw <command>` until a published
 * binary exists.
 *
 * @module @paw/bin/paw
 */

import { cliArgs } from '../packages/cli/src/infrastructure/install.js';

const [command, ...rest] = process.argv.slice(2);
if (command === 'hook') {
  const { runHookCommand } = await import(
    '../packages/cli/src/infrastructure/commands/hookCommand.js'
  );
  process.exitCode = await runHookCommand(rest);
} else {
  const { spawn } = await import('node:child_process');
  spawn(process.execPath, cliArgs(process.argv.slice(2)), { stdio: 'inherit' }).on(
    'exit',
    (code) => process.exit(code ?? 0),
  );
}
