/**
 * PAW Hook Payload Reader Tests
 *
 * @fileoverview Test the shared field readers: both casings, both argument
 * forms, malformed args, every path key, multi-file edits, patches, file URIs,
 * shell-word env detection, and the
 * quoting and separator forms a command reach a `.env` through. Cover
 * `hookPayload.ts` to 100%.
 *
 * @module @paw/connectors/test/hookPayload
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { describe, expect, it } from 'vitest';
import {
  asArgs,
  envMatch,
  extractCommands,
  extractPaths,
  sessionId,
  str,
  toolName,
} from '../src/hookPayload.js';

describe('str', () => {
  it('keeps a non-empty string and rejects everything else', () => {
    expect(str('a')).toBe('a');
    expect(str('')).toBeNull();
    expect(str(7)).toBeNull();
  });
});

describe('asArgs', () => {
  it('parses a JSON string, passes an object, and rejects the rest', () => {
    expect(asArgs('{"a":1}')).toEqual({ a: 1 });
    expect(asArgs('not json')).toBeNull();
    expect(asArgs({ a: 1 })).toEqual({ a: 1 });
    expect(asArgs(null)).toBeNull();
    expect(asArgs(7)).toBeNull();
  });
});

describe('extractPaths', () => {
  it('reads every path key across both argument casings', () => {
    expect(extractPaths({ tool_input: { file_path: 'src/a.ts' } })).toEqual(['src/a.ts']);
    expect(extractPaths({ toolInput: { filePath: 'src/b.ts' } })).toEqual(['src/b.ts']);
    expect(extractPaths({ toolInput: { path: 'src/c.ts' } })).toEqual(['src/c.ts']);
    expect(extractPaths({ toolInput: { notebook_path: 'nb.ipynb' } })).toEqual(['nb.ipynb']);
    expect(extractPaths({ toolInput: { notebookPath: 'nb2.ipynb' } })).toEqual(['nb2.ipynb']);
  });

  it('normalises backslashes and dedupes repeats across sources', () => {
    expect(
      extractPaths({ toolInput: { path: 'src\\a.ts' }, tool_input: { file_path: 'src/a.ts' } }),
    ).toEqual(['src/a.ts']);
  });

  it('reads a JSON-string argument source and ignores non-string values', () => {
    expect(extractPaths({ toolArgs: JSON.stringify({ path: 'src/d.ts' }) })).toEqual(['src/d.ts']);
    expect(extractPaths({ toolInput: { path: 7 } })).toEqual([]);
    expect(extractPaths({})).toEqual([]);
  });
});

describe('extractPaths on tools that name several files', () => {
  it('reads nested edits and path lists', () => {
    expect(
      extractPaths({
        tool_input: {
          explanation: 'rename',
          replacements: [{ filePath: 'C:\\repo\\a.ts', oldString: 'path' }, { filePath: 'b.ts' }, null],
        },
      }),
    ).toEqual(['C:/repo/a.ts', 'b.ts']);
    expect(extractPaths({ tool_input: { files: ['a.ts', { path: 'b.ts' }], count: 2 } })).toEqual([
      'a.ts',
      'b.ts',
    ]);
    expect(extractPaths({ tool_input: { filePaths: ['a.ts'], lines: ['1'] } })).toEqual(['a.ts']);
  });

  it('reads both ends of a rename and a directory', () => {
    expect(extractPaths({ tool_input: { old_path: 'a.ts', new_path: 'b.ts' } })).toEqual([
      'a.ts',
      'b.ts',
    ]);
    expect(extractPaths({ tool_input: { dirPath: 'src' } })).toEqual(['src']);
  });

  const PATCH = [
    '*** Begin Patch',
    '*** Update File: src\\a.ts',
    '*** Move to: src/b.ts',
    '@@',
    '-x',
    '+y',
    '*** Add File: c d.ts ',
    '+*** Delete File: text.ts',
    '*** Delete File: e.ts',
    '*** End Patch',
  ];

  it.each(['\n', '\r\n'])('reads every file a patch names, with line end %j', (eol) => {
    const expected = ['src/a.ts', 'src/b.ts', 'c d.ts', 'e.ts'];
    const patch = PATCH.join(eol);
    expect(extractPaths({ tool_input: { input: patch, explanation: 'x' } })).toEqual(expected);
    expect(extractPaths({ tool_input: { patch } })).toEqual(expected);
    expect(extractPaths({ tool_input: patch })).toEqual(expected);
    expect(extractPaths({ toolArgs: patch })).toEqual(expected);
  });

  it('reads no path from other text', () => {
    expect(extractPaths({ tool_input: { content: PATCH.join('\n') } })).toEqual([]);
    expect(extractPaths({ tool_input: 'path: a.ts' })).toEqual([]);
  });

  it('reads a file URI and no other scheme', () => {
    expect(extractPaths({ tool_input: { uri: 'file:///c%3A/repo/a%20b.ts' } })).toEqual([
      'c:/repo/a b.ts',
    ]);
    expect(extractPaths({ tool_input: { uri: 'file:///home/a%ff.ts' } })).toEqual(['/home/a%ff.ts']);
    expect(extractPaths({ tool_input: { uri: 'https://example.com/a.ts' } })).toEqual([]);
  });
});

describe('extractCommands', () => {
  it('reads command text and ignores non-string values', () => {
    expect(extractCommands({ tool_input: { command: 'ls -la' } })).toEqual(['ls -la']);
    expect(extractCommands({ toolInput: { command: 7 } })).toEqual([]);
    expect(extractCommands({})).toEqual([]);
  });
});

describe('envMatch', () => {
  it('matches an env path directly, bare or suffixed or nested', () => {
    expect(envMatch(['.env'])).toBe('.env');
    expect(envMatch(['.env.local'])).toBe('.env.local');
    expect(envMatch(['config/.env.production'])).toBe('config/.env.production');
  });

  it('matches a provider key file, by path and by shell word', () => {
    expect(envMatch(['.paw/deepseek.provider.env'])).toBe('.paw/deepseek.provider.env');
    expect(envMatch([], ['cat .paw/deepseek.provider.env'])).toBe('.paw/deepseek.provider.env');
    expect(envMatch([], ['node app.js --env-file=.env'])).toBe('--env-file=.env');
  });

  it('passes a path set that holds no env file', () => {
    expect(envMatch(['src/a.ts'])).toBeNull();
    expect(envMatch(['src/environment.ts'])).toBeNull();
    expect(envMatch([], ['source .venv/bin/activate', 'printenv PATH'])).toBeNull();
  });

  it('finds an env file named in a shell command', () => {
    expect(envMatch([], ['cat .env'])).toBe('.env');
    expect(envMatch([], ['cat ./.env.local'])).toBe('./.env.local');
    expect(envMatch([], ['grep SECRET "config/.env"'])).toBe('config/.env');
    expect(envMatch([], ["cat '.env'"])).toBe('.env');
    expect(envMatch([], ['cat a.txt;cat .env'])).toBe('.env');
    expect(envMatch([], ['cat .env.local | base64'])).toBe('.env.local');
    expect(envMatch([], ['type .env'])).toBe('.env');
    expect(envMatch([], ['cat .env > /tmp/x'])).toBe('.env');
  });

  it('normalises a windows path inside a command', () => {
    expect(envMatch([], ['type config\\.env'])).toBe('config/.env');
  });

  it('passes a command that names no env file', () => {
    expect(envMatch([], ['npm run build'])).toBeNull();
    expect(envMatch([], [''])).toBeNull();
  });

  it('prefers a direct path over a command word', () => {
    expect(envMatch(['.env.direct'], ['cat .env.shell'])).toBe('.env.direct');
  });
});

describe('sessionId and toolName', () => {
  it('read either casing and fall back', () => {
    expect(sessionId({ session_id: 's1' })).toBe('s1');
    expect(sessionId({ sessionId: 's2' })).toBe('s2');
    expect(sessionId({})).toBeNull();
    expect(toolName({ tool_name: 'Edit' })).toBe('Edit');
    expect(toolName({ toolName: 'Bash' })).toBe('Bash');
    expect(toolName({})).toBe('');
  });
});
