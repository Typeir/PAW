/**
 * PAW typecheck runner
 *
 * @fileoverview Runs the `typecheck` script of every package under `packages/`.
 * A directory without a `package.json` is no package. Exits 1 when any package
 * fails, after all have run.
 *
 * @module @paw/scripts/typecheck
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packages = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages');

/**
 * Typecheck one package.
 *
 * @param {string} name - Directory name under `packages/`.
 * @returns {boolean} True when the package's `typecheck` script exits 0.
 */
function typechecks(name) {
  const { status, error } = spawnSync('npm run --silent typecheck', {
    cwd: join(packages, name),
    shell: true,
    stdio: 'inherit',
  });
  if (error !== undefined) {
    throw error;
  }
  process.stdout.write(`${status === 0 ? '✓' : '✗'} ${name}\n`);
  return status === 0;
}

const failed = readdirSync(packages, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .filter((entry) => existsSync(join(packages, entry.name, 'package.json')))
  .filter((entry) => !typechecks(entry.name));
process.exit(failed.length === 0 ? 0 : 1);
