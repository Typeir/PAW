# Linters as gates

A linter is a gate that declares `tool` instead of `check`. Put one file per linter into `.paw/gates/`.
pawd picks it up on the next edit, without a restart.

## ESLint

`.paw/gates/eslint.gate.mjs`:

```js
export const gate = {
  id: 'eslint',
  name: 'ESLint',
  port: 'code-quality',
  severity: 'critical',
  appliesTo: ['.ts', '.tsx'],
  tool: {
    package: 'eslint',
    bin: 'eslint',
    args: (files) => ['--format', 'json', '--no-warn-ignored', '--', ...files],
    output: 'eslint',
  },
};
```

ESLint errors take the severity of the gate, so here they block. ESLint warnings stay `warning`, so they
nudge unless `blockOn` is `warning`. With `severity: 'warning'` nothing ESLint finds blocks by default.

`--no-warn-ignored` needs ESLint 9 or a flat config. Without it, ESLint reports a warning for each file
its own config ignores.

## TypeScript

`.paw/gates/tsc.gate.mjs`:

```js
export const gate = {
  id: 'tsc',
  name: 'TypeScript',
  port: 'build-integrity',
  severity: 'critical',
  appliesTo: ['.ts', '.tsx'],
  detached: true,
  tool: {
    package: 'typescript',
    bin: 'tsc',
    args: () => ['--noEmit', '--pretty', 'false'],
    output: 'tsc',
  },
};
```

`tsc` checks the whole project, which takes longer than a hook may. `detached: true` runs it behind the
hook: type errors nudge the agent and never block a tool. `paw gates` waits for it, so with
`severity: 'critical'` a type error in a changed file fails the pre-commit hook.

## Any other linter

| Field | Value |
| ----- | ----- |
| `package` | npm package in the project's `node_modules` that ships `bin`. Omit it to run `bin` from PATH |
| `bin` | Command name |
| `args(files)` | Arguments. `files` are relative to the project root, which is the working directory |
| `output` | `'eslint'`, `'tsc'`, or `(stdout) => findings` |
| `timeoutMs` | Default 5000 in a hook, 180000 when detached. `paw gates` gives at least 180000 |

- No shell runs, so on Windows a command from PATH must be an executable, not a `.cmd` file.
- A finding is `{ file, rule, message }`, with optional `line` and `severity`. `file` may be absolute.
- A parser throws on output it does not understand. A thrown error is a `gate-error`; an empty list
  means that the files are clean.

Ruff, from PATH:

```js
tool: {
  bin: 'ruff',
  args: (files) => ['check', '--output-format', 'json', '--', ...files],
  output: (stdout) =>
    JSON.parse(stdout).map((found) => ({
      file: found.filename,
      line: found.location.row,
      rule: `ruff/${found.code}`,
      message: found.message,
    })),
},
```
