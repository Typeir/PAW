#!/usr/bin/env node
/**
 * PAW CLI launcher
 *
 * @fileoverview Runs the V1 CLI (`packages/cli`) in this process, so stopping this
 * process stops the CLI. `paw hook` is plain JavaScript, because a host calls it on
 * every tool call; every other command registers tsx's loaders first. tsx is loaded
 * by absolute path from the cli package's own dependencies: a bare `tsx` import
 * resolves against the caller's working directory and fails outside a repository
 * that holds tsx. `paw <command>` until a published binary exists.
 *
 * @module @paw/bin/paw
 */

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLI_PACKAGE } from '../packages/cli/src/infrastructure/install.js';

const [command, ...rest] = process.argv.slice(2);
if (command === 'hook') {
  const { runHookCommand } = await import(
    '../packages/cli/src/infrastructure/commands/hookCommand.js'
  );
  process.exitCode = await runHookCommand(rest);
} else {
  const tsx = join(CLI_PACKAGE, 'node_modules', 'tsx', 'dist');
  for (const system of ['cjs', 'esm']) {
    const { register } = await import(pathToFileURL(join(tsx, system, 'api', 'index.mjs')).href);
    register();
  }
  await import(pathToFileURL(join(CLI_PACKAGE, 'src', 'infrastructure', 'main.ts')).href);
}
