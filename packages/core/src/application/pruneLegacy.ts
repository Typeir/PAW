/**
 * PAW Prune Legacy
 *
 * @fileoverview Remove pre-5.0 leftovers from a repo's `.paw/`. Sequence only;
 * {@link planPrune} decides what goes. The plan is complete before the first
 * removal, so an unreadable config removes nothing.
 *
 * @module @paw/core/application/pruneLegacy
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { configPathFor } from '../domain/initScaffold.js';
import {
  LEGACY_FILES,
  LEGACY_HOST_CONFIG,
  LEGACY_TREES,
  planPrune,
  type PrunePlan,
} from '../domain/legacyLayout.js';
import { joinPath } from '../domain/paths.js';
import type { FileSystemPort, FileTreePort } from '../ports/index.js';

/**
 * Plan a prune against a repo root; remove nothing.
 *
 * @param {string} root - The repo root.
 * @param {FileSystemPort} fs - Filesystem port; only read.
 * @param {FileTreePort} tree - File tree port; only listed.
 * @returns {Promise<PrunePlan>} The plan a prune would execute.
 * @throws {Error} When existing config present but unreadable.
 */
export async function readPrunePlan(
  root: string,
  fs: FileSystemPort,
  tree: FileTreePort,
): Promise<PrunePlan> {
  const files: string[] = [];
  for (const file of LEGACY_FILES) {
    if ((await fs.readText(joinPath([root, file]))) !== '') {
      files.push(file);
    }
  }
  for (const dir of LEGACY_TREES) {
    const names = await tree.listFiles(joinPath([root, dir]));
    files.push(...names.map((name) => joinPath([dir, name])));
  }
  return planPrune({
    files,
    config: await fs.readText(configPathFor(root)),
    hostConfig: await fs.readText(joinPath([root, LEGACY_HOST_CONFIG])),
  });
}

/**
 * Remove pre-5.0 leftovers from a repo root; return the executed plan.
 *
 * @param {string} root - The repo root.
 * @param {FileSystemPort} fs - Filesystem port.
 * @param {FileTreePort} tree - File tree port.
 * @returns {Promise<PrunePlan>} The plan that was executed.
 * @throws {Error} When existing config present but unreadable.
 */
export async function applyPrune(
  root: string,
  fs: FileSystemPort,
  tree: FileTreePort,
): Promise<PrunePlan> {
  const plan = await readPrunePlan(root, fs, tree);
  for (const file of plan.removes) {
    await tree.removeFile(joinPath([root, file]));
  }
  for (const dir of plan.emptyDirs) {
    await tree.removeEmptyDir(joinPath([root, dir]));
  }
  if (plan.config !== null) {
    await fs.writeText(configPathFor(root), plan.config);
  }
  return plan;
}
