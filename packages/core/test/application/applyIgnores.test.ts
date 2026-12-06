/**
 * PAW Apply Ignores Tests
 *
 * @fileoverview Cover `applyIgnores`: ignored files, directives per gate and
 * line, unreadable files, and one read per file.
 *
 * @module @paw/core/test/application/applyIgnores
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it, vi } from 'vitest';
import { applyIgnores } from '../../src/application/applyIgnores.js';

/**
 * Finding on a file.
 *
 * @param {string} file - File the finding names.
 * @param {number} [line] - Line of the finding.
 * @returns {{ file: string; line?: number; rule: string; message: string }} The finding.
 */
const on = (file: string, line?: number) => ({ file, line, rule: 'r', message: 'm' });

describe('applyIgnores', () => {
  it('drops findings on ignored files without reading them', async () => {
    const readFile = vi.fn(async () => '');
    const left = await applyIgnores('g', [on('gen/a.ts'), on('src/a.ts')], {
      isIgnored: (path) => path.startsWith('gen/'),
      readFile,
    });
    expect(left).toEqual([on('src/a.ts')]);
    expect(readFile.mock.calls).toEqual([['src/a.ts']]);
  });

  it('drops only the findings a directive covers, reading each file once', async () => {
    const readFile = vi.fn(async () => '/* paw:gate:g:r ignore-nextline */\nx\ny');
    const findings = [on('src/a.ts', 2), on('src/a.ts', 3)];
    const deps = { isIgnored: () => false, readFile };
    expect(await applyIgnores('g', findings, deps)).toEqual([on('src/a.ts', 3)]);
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(await applyIgnores('other', findings, deps)).toEqual(findings);
  });

  it('keeps a finding on a file it cannot read', async () => {
    const left = await applyIgnores('g', [on('src/gone.ts')], {
      isIgnored: () => false,
      readFile: async () => Promise.reject(new Error('ENOENT')),
    });
    expect(left).toEqual([on('src/gone.ts')]);
  });
});
