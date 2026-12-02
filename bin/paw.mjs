#!/usr/bin/env node
/**
 * PAW CLI launcher
 *
 * @fileoverview Runs the V1 CLI (`packages/cli`) in this process: registers
 * tsx's ESM loader, then imports the CLI entry. No child process, so stopping
 * this process stops the CLI. tsx is loaded by absolute path from the cli
 * package's own dependencies: a bare `tsx` import resolves against the
 * caller's working directory and fails outside a repo that holds tsx.
 * `paw <command>` until a published binary exists.
 *
 * @module @paw/bin/paw
 */

import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cliPkg = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'cli');
const tsxApi = join(cliPkg, 'node_modules', 'tsx', 'dist', 'esm', 'api', 'index.mjs');
const entry = join(cliPkg, 'src', 'infrastructure', 'main.ts');
const { register } = await import(pathToFileURL(tsxApi).href);
register();
await import(pathToFileURL(entry).href);
