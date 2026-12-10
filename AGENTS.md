# AGENTS.md

Guidance for coding agents working in this repository. `CLAUDE.md` imports this file; Copilot,
Cursor, and Codex read it directly.

---

## What PAW is

PAW is a **harness over a harness**. It does not replace the agent runtime and it is not a model
client. It sits above a host runtime (Copilot CLI/SDK, an editor agent) and polices that runtime's
loop — what goes **in** to the model, and what comes **out** of its tool calls — so an agent's work
lands inside the repository's own standards instead of beside them.

The agent never calls PAW and cannot opt out. The host fires hooks; a `HostConnector` translates the
host's native payload into a canonical `PawEvent`; `handleEvent` routes it. Three points matter:

```
 prompt.submitted ──▶ inject L1 context          (input:  what the model is told)
 tool.pre         ──▶ allow · allow+nudge · deny (input:  what the model may do)
 tool.post        ──▶ gates → store              (output: what the model actually did)
                          │
                          └── violations recorded here are what the NEXT tool.pre reads
```

That cycle is the product. `tool.post` judges an edit against the repo's gates and records what
failed; the next `tool.pre` reads that record and decides. Before it denies, `tool.pre` runs the gates
again on the violated files and drops what no longer fails. Enforcement is a feedback loop across two
hook events, not a check inside one.

**It fails open.** `paw hook` is a thin stdin/stdout client of the daemon; if `pawd` is down or
errors, it writes the host's do-nothing output. A broken harness must never wedge the agent.

## Hosts

PAW targets three hosts, in this order:

1. **VS Code Copilot agent mode** — `.github/hooks/*.json` in VS Code's format (PascalCase events,
   per-OS command keys), through the `copilot-hooks` connector.
2. **Claude Code** — through the `claude-hooks` connector.
3. **PAW's own herd** — Copilot SDK sessions carry pawd's hooks programmatically (`sdk-hooks`).

Copilot CLI is low priority: its config-file hooks drop `userPromptSubmitted` output and give
`preToolUse` no `additionalContext`, so do not treat its limits as blocking. The Copilot cloud agent
is out of scope. When a capability can go through more than one Copilot surface, use the SDK.

## The enforcement contract

`decidePreToolUse` ([packages/core/src/domain/enforcement.ts](packages/core/src/domain/enforcement.ts))
is the most load-bearing function in the repo. It is pure — adapters resolve tool payloads,
`.pawignore` and `protectedPaths` matches, and the violation set before calling it. Its order is deliberate; do not
reorder it:

1. **Secrets first.** A tool touching `.env` is denied even when read-only. Credentials must never
   enter model context.
2. Exempt (read-only) tools are otherwise always allowed.
3. **Protected paths.** A target that matches `protectedPaths` → deny, whatever the violations, the
   ignores, and the fix path say.
4. No unresolved violations → allow.
5. Every targeted path `.pawignore`d → allow.
6. **The fix path.** Touching a file that has a direct violation is always allowed — otherwise the
   agent could never repair what it broke.
7. Only indirect-fix violations remain → allow **with a nudge** in `additionalContext`.
8. Otherwise a direct violation exists elsewhere → deny, naming the files.

Findings come from `.paw/gates/*.gate.*`, the repo's own rules, linters included. Their severity
decides what they do:

- **At or above `blockOn`: the finding blocks.** `blockOn` in `.paw/config.json` is `critical`
  (default) or `warning`. A finding's own `severity` wins over its gate's.
- **Below it: the finding nudges.** It is recorded with `indirectFix: true`, shows up on a later tool
  call, and clears in any order. `info` findings are not recorded.
- `paw gates` exits 1 only when a finding blocks, by the same rule.
- `paw doctor` refuses another value of `blockOn`; pawd logs it and uses `critical`; `paw gates` fails.

### Tool gates and detached gates

A gate declares either `check`, its own code, or `tool`, a command whose output PAW reads. Examples for
ESLint and `tsc`: [docs/16-linters-as-gates.md](docs/16-linters-as-gates.md).

- A gate runs only when one of the paths it gets ends with an entry of `appliesTo`. An empty list, `everyFile`,
  and the secrets gate take any path. A `tool.post` from a read-only tool runs no gate.
- A tool that does not start, times out, prints something unexpected, or fails without a finding is a
  `gate-error`, which is critical. Findings on files the gate was not given are dropped.
- **`detached: true`** runs a gate after the hook has answered. Its findings are project-scoped and
  never block a tool, whatever their severity; `paw gates` waits for it and counts them in full.
- **`related(path)`** on a gate returns the project-relative files whose findings an edit of `path` can
  fix, such as the source a test covers. pawd asks every gate after each edit. A named file that still has
  an open row is gated with the edit, and every session's row whose finding is gone clears. Nothing is
  recorded against a named file and nothing it reports blocks. A run with a `gate-error` clears nothing;
  rows of detached gates wait for the next detached run. A `related` that throws or returns anything but
  an array of strings is logged to `.paw/daemon.log` and ignored.
- One detached run at a time. It covers the edited files and every file that still has a late finding.
  An edit clears the file's late findings; the result for a file edited during a run is dropped, and
  the next run covers it. A detached gate that fails changes no row and goes to `.paw/daemon.log`.

## Architecture

Imports flow one way: **shells → adapters → core**. Nothing imports a shell.

- `@paw/core` is a **pure library**: domain, ports, application. No I/O except through a port, no
  Node built-ins beyond types, browser-safe. If you need a filesystem, a socket, or a clock, define
  or use a port and implement it in `@paw/adapters`.
- `@paw/adapters` implements those ports against the real world.
- `@paw/cli`, `@paw/tui`, `@paw/gui`, `@paw/electron` are shells. **They hold no rules.** A rule that
  appears in a shell is a bug — it will diverge across the four surfaces.
- `@paw/daemon` (`pawd`) owns the store, the gate cache, hook dispatch, and all model egress. It
  serves one repository over TLS on loopback.

The four surfaces are deliberately fed by **one engine**. When adding a feature, find the core
function the CLI, TUI, and console all call and add it there — not three times.

See [README.md](README.md) for the full package table and the model-egress path.

> **Do not build a new MCP server, tool registry, or permission system.** The Copilot SDK runtime is
> that, and consuming it is the reason PAW sits on the runtime at all.

## Three binding constraints

Coverage is enforced by the test runner; the other two by review.

1. **TDD, 100% coverage** on all four axes (statements, branches, functions, lines) in every package.
   Process/socket/DOM/OS I/O lives in an excluded shell, proven by E2E or integration tests. Prefer
   code with no untestable branch over an exclusion.
2. **`packages/core` is pure.** See above.
3. **Fail loud.** No silent catches. A refusal is data: return `{ ok: false, reason }` and let the
   caller surface the reason.

## Documentation style — nmctpv

*No me cuentes tu puta vida.* A comment is a technical specification, not an essay. The operator
enforces this actively.

- `@fileoverview`: 1–3 dry sentences — what the module is, and the facts a caller needs.
- Every function and interface: one line, then complete `@param`/`@returns`/`@property` tags.
- **No inline comments.** Extract a named helper and document that.
- **Cut**: rationale, design narration, history, metaphor, value words (robust, elegant, seamless),
  contrast rhetoric ("X, not Y"), and anything the code already says.
- **Keep**: units, ranges, defaults, error conditions, side effects, hard limits, security constraints.

Reasoning that must survive goes in **`.ignore/tasks/`** (gitignored), not in source. Read that
directory before starting — it holds the handoffs and the decision record for every phase, including
why things that look wrong are the way they are.

## Commands

There are **no npm workspaces.** Each package is standalone with `file:../x` dependencies, so
everything runs per package:

```bash
cd packages/<pkg> && npm test          # vitest, NO coverage
cd packages/<pkg> && npm run test:cov  # vitest + the 100% thresholds — the real gate
cd packages/<pkg> && npm run typecheck # tsc --noEmit

npx vitest run test/domain/foo.test.ts            # one file
npx vitest run test/domain/foo.test.ts -t "name"  # one test
npx vitest run -u                                 # update snapshots (gui regression suite)
```

`npm test` does **not** check coverage — only `test:cov` does. Green tests are not a green gate.

```bash
npm run typecheck                      # every package's typecheck, from the repository root
npm run build:console                  # REQUIRED after any packages/gui change
npm run demo                           # fixture config + plan
paw ui --read-only                     # console that may not write config; every toggle refuses
paw ui --headless                      # print the URL, open nothing
```

The console is served from a **built bundle**. Editing `packages/gui` and reloading shows stale UI
until `npm run build:console` runs.

## Environment (Windows)

- npm and node need a Node 22 runtime on PATH. Check with `node --version`; when a version manager
  shim fails in one shell, activate the runtime there or use another shell.
- `file:` dependencies are usually symlinks, but **some are stale copies** — a package can silently
  fail to see new exports from `@paw/core`. Check with `ls -l packages/<pkg>/node_modules/@paw/`;
  repair with `New-Item -ItemType Junction` (a junction needs no elevation, a symlink does).
- Electron: clear `ELECTRON_RUN_AS_NODE` or `require('electron')` returns a path string and dies on
  `app.whenReady`. `electron dist/main.cjs --root=<repo> --capture` writes `dist/capture.png`.
- Console styles are SCSS partials under `packages/gui/src/presentation/styles/`. `console.scss`
  lists them in cascade order, so reordering a `@use` can change which rule wins.

## Proving a change

Green tests are the floor. A change is done when the real path it touches has run in a throwaway
repository. Do not report "unverified" for anything a scratch repository can show.

- **Scratch repository.** Create it under the OS temp directory, or your host's scratchpad:
  `git init`, a `.paw/config.json`, and the fixtures the change needs — a gate in `.paw/gates/`.
  Delete it when done.
- **Hooks.** Pipe a complete host payload into `paw hook --<host> <event>` **from bash**. Include
  the event-name field (`hook_event_name` for Claude Code, `hookEventName` for Copilot); without
  it the connector places nothing and the call allows. Windows PowerShell 5.1 corrupts JSON piped
  into a native process — PAW reads `{}` and allows everything, which looks like a broken rule.
- **pawd.** `paw hook` starts pawd for the repository it runs in; `paw daemon stop` from that
  repository stops it. Autostart re-runs `process.argv[1]` with `__pawd`, so a script that calls
  `ensurePawd` spawns itself, not pawd — start pawd with one `paw hook` call first.
- **Agent behaviour.** To prove an agent sees and uses something — the context a hook injects —
  run a headless agent session in the scratch repository, restrict its
  tools to the command under test, and read its tool calls. Claude Code:
  `claude -p "<task>" --allowedTools "Bash(paw gates:*)" --output-format stream-json --verbose`.
  It spends tokens: keep the prompt small and `--max-turns` low.
- **Live model path, no tokens.** `PAW_SDK_LIVE=1 npx vitest run test/model/sdkModel.integration.test.ts`
  in `packages/daemon` runs the real Copilot runtime against a stub model, herd hooks included.
- **Egress gate.** `PAW_SDK_LIVE=1 npx vitest run test/integration/egress.integration.test.ts` in
  `packages/daemon` (Windows) proves every model request leaves through PAW egress and no member
  built-in reaches the network outside it. Run it before changing the `@github/copilot-sdk` pin;
  a built-in the sweep has not probed fails the run until it gets sweep arguments or a denial in
  `copilotTools.ts`. Shared stubs live in `test/support/`.
- **Console.** `--capture` renders a fixed 1280×800 window; an element below the fold does not
  show. Prove those by the jsdom tests and the regression snapshot, and say so.

## Consumer `.paw/` layout

- Attaching copies no framework code. `paw sync` re-applies init in merge mode and removes what the
  pre-5.0 sync generated; the names are in
  [packages/core/src/domain/legacyLayout.ts](packages/core/src/domain/legacyLayout.ts).
- The prune matches exact generated names. Gates, plugins, and unknown files are kept and reported.
  Compiled hooks stay while `.github/hooks/hooks.json` still runs them.
- `.paw/healthCheckTypes.ts` holds the gate types a consumer's gates import. It belongs to the
  consumer and is tracked there: `.paw/.gitignore` must not list it and the prune must not remove it.
- PAW has no work-tracker backends, no modules, and no connector list. `paw doctor` reports a
  `connectors` key and a `modules` key; it exits 1 and changes nothing. For `eslint` and `tsc` in
  `connectors` it names the gate that replaces them. The host's hook file decides which host runs PAW;
  the singular `connector` key stays required. `.paw/tasks.json`, `.paw/openproject.*`,
  `.paw/modules/`, and skills a module copied into `.claude/skills/` are the consumer's files: PAW
  does not delete them.

## Ignoring files and findings

`paw gates`, the TUI, and pawd share one implementation: `pawIgnoreMatcher` and `applyIgnores` in
core, called from `executeGates` in `@paw/adapters`. pawd also uses the matcher for `tool.pre`.

- **`.pawignore`** at the repository root: one glob per line, `#` comments. A line that matches a
  directory covers everything below it, so `dir`, `dir/`, and `dir/*` all cover nested files. A name
  without an inner `/` matches at any depth; a pattern with one is anchored at the root. `!` is not
  supported. `.paw`, `.git`, `node_modules`, `dist`, `coverage`, `.next`, and
  `.claude/worktrees` are always skipped.
- An ignored file reaches no gate except those with `everyFile`. Its recorded violations stop blocking,
  unless such a gate still reports them.
- **`everyFile: true`** on a gate: `.pawignore` and the built-in skips do not apply, neither to the files
  it gets nor to its findings. It gets every given file that git does not ignore, tracked files in
  `.paw/` included. A file that is tracked or staged is never git-ignored. Files in a submodule follow
  the submodule's rules. Where git gives no answer, the built-in skips apply. The gate with id `secrets`
  has it without declaring it and cannot turn it off.
- **Directives** in a block, MDX, or HTML comment: `paw:gate:{id}[:{rule}] ignore` for the whole
  file, `ignore-nextline` for the next line. `*` matches any gate or rule. They never
  apply to `gate-error`. They work for the secrets gate too.
- **`noDirectives: true`** on a gate: directives do not silence it, `*` included.
- The `.env` denial in `tool.pre` is not a gate and is not affected by either form.

## Gates on a commit

`paw gates --staged`, the pre-commit hook, runs the gates with `staged: true` in the context. In a hook,
in `paw gates`, and in the TUI it is false.

- A gate that compares the index with `HEAD` must return a pass when `staged` is false. Otherwise it
  reports what is staged on every edit, and the agent it blocks cannot unstage: `Bash` is denied.
- **`deletions: true`** on a gate: `changedFiles` also holds the paths the commit deletes, the old path of
  a rename included. `targetFiles` never returns them. Other gates do not get them, and do not run when
  a commit only deletes.
- Outside a commit nothing is filtered: `changedFiles` may name a file that is gone, `targetFiles` does not.

### Approving one commit

The operator can let one refused commit pass a gate that declares `approvable: true` and
`noDirectives: true`. `secrets` never qualifies, nor does a gate that threw. Rules:
`commitApproval.ts` and `commitApprovals.ts` in core, `nodeCommitApprovals.ts` in `@paw/adapters`.

- `paw gates --staged` records each critical refusal of such a gate with its findings in
  `.paw/approvals.json`, which git ignores. Approvals stay there with the times they were given and
  used; delete the file to start over.
- An approval covers one gate, one tree hash, and one `HEAD`, for 15 minutes (`APPROVAL_MINUTES`). Other
  content needs a new one.
- It ends with the commit: used once, and its tree is in the reflog of `HEAD`. When the commit did not
  happen, because another hook or a closed editor stopped it, the same content passes again until the
  approval ends. Without a reflog it ends with the first passing run.
- **Only an answer typed at a prompt approves:** `approvals` in `paw tui`, or the terminal that runs
  `paw ui` after a click in the console's Gates section. No `paw` command, hook, RPC or HTTP verb
  approves. Batch mode of `paw tui` only lists, and `paw ui` refuses when stdin is not a terminal. Keep
  it that way: an agent can call everything else.
- Agent tools may not write `.paw/approvals.json`, whatever `protectedPaths` holds.
- **Not stopped:** `git commit --no-verify`, a shell command that writes the file, and an agent that
  drives a terminal.
- The desktop shell started without `paw ui` has no terminal and serves no approvals. Use `paw tui`.

## Protected paths

`protectedPaths` in `.paw/config.json` lists globs of files no agent tool may write, by the glob rules of
`.pawignore`. Default: none. Logic: `protectedPaths.ts` in core, `nodeProtectedPaths.ts` in
`@paw/adapters`.

- `tool.pre` denies a writing tool when any of its targets matches, in every host. The message tells the
  agent to tell the user. Read-only tools stay allowed. There is no override: the operator edits the
  config.
- Targets are every path the tool names: nested edits, path lists, both ends of a rename, and the files
  in a patch. Each is tested as given and with its links resolved, without regard to case on Windows and
  macOS. The copies in `.claude/worktrees/<name>/` are covered.
- The list is read per tool call, no restart. A refused entry is logged to `.paw/daemon.log` and reported
  by `paw doctor`; the other entries stay in force. While the config does not read, pawd keeps the last
  list. `paw sync` keeps the key and never adds it.
- Protect `.paw/config.json` and the host's hook file along with the gates. Without that, an agent can
  switch the protection off.
- An agent cannot fix a violation in a protected file. The operator has to.
- **Not caught:** shell commands, hard links, MCP tools the host's matcher leaves out, files a language
  server changes in a symbol rename, and another git worktree outside the repository. When pawd does not
  answer, the tool is allowed.

## The hook client

`paw hook` runs on every tool call, so with a pawd up it is one node process that loads no TypeScript.
`bin/paw.mjs` runs it in its own process; every other command goes through tsx.

- The client is plain JavaScript with JSDoc types, checked by `tsc`: `hookCommand.js`, `install.js`, and
  `hook.js` in cli, `endpoint.js` and `rpcClient.js` in daemon, `rpcWire.js` in core. The TypeScript code
  imports the same files. There is no build step and no second copy. `hookClient.e2e.test.ts` fails when
  one of them imports anything else.
- Payload translation, gates, and policy stay in pawd. The token goes over the socket only.
- **No pawd answers:** the client runs `paw __ensure <root>` through tsx, which starts one, and asks again.
- **pawd runs other code:** at each handshake pawd says which checkout it was started from and whether the
  sources of `@paw/cli` and its local dependencies are unchanged (`codeWatch.ts`). A hook stops a pawd with
  another answer, or with none, and starts a current one. If that one is stale too, its answer counts and
  stderr says so. Two checkouts that serve the same repository replace each other's pawd.
- Gate modules are the consumer's code and not part of this check. pawd reloads a changed gate file, but
  not a file that gate imports: run `paw daemon restart` after changing one.

## Claude Code hooks

`paw init` and `paw sync` write no host hook file. A consumer tracks `.claude/settings.json` with
`SessionStart`, `PreToolUse`, `PostToolUse`, and `SessionEnd` entries. `UserPromptSubmit` does nothing in
PAW yet.

- **`SessionStart`** runs `paw hook --claude session.start` with `"async": true`. It starts pawd in the
  background, so the first edit does not wait for it.
- **No HTTP hooks:** their URL is fixed in the tracked file, the token would have to be in an environment
  variable before Claude Code starts, a refused connection is a failed hook, and they cannot start pawd.

- **Command:** `if command -v paw >/dev/null 2>&1; then paw hook --claude tool.pre; fi`. Without the check, a
  machine without `paw` gets a "hook failed" notice on every call. Add `"onFailure": "continue"` to
  `PreToolUse`: where Git Bash is missing on Windows, the command runs in PowerShell, and its failure
  would block the call.
- **Matchers:** `Edit|Write|NotebookEdit|Bash|PowerShell|Grep` before, `Edit|Write|NotebookEdit` after.
  `Read` needs the hook only for the `.env` denial: filter it with `"if": "Read(**/.env*)"` and
  `"if": "Read(**/*.env)"`. `Grep` cannot be filtered by path.
- **Timeouts** are in seconds. `SessionEnd` hooks get 1.5 s by default, which is less than a cold pawd
  start: set one.
- **Root:** Claude Code runs a hook in the directory Claude last changed to. `paw hook --claude` uses
  `CLAUDE_PROJECT_DIR`.
- **Subagents** carry their parent's `session_id` plus an `agent_id` (observed with 2.1.332). One session is
  one scope: a violation blocks the parent and every sibling until any of them fixes the file.
- **Shell tools:** while a violation blocks, every `Bash` and `PowerShell` call is denied, harmless ones
  included, because a command names no target. A command that names a `.env` file is always denied. A file
  a command writes is not gated until a later edit of that file or the commit. `Monitor` commands reach the
  `Bash` matcher.
- A file the user attaches with `@` runs no tool, so no hook sees it.

## Sessions and violations

A violation belongs to the session that raised it, or to the project when it has no session id. A
session sees its own rows and the project's.

- **`escalateViolations`** in `.paw/config.json`, boolean, default `false`. When `true`, the end of a
  session escalates its unresolved blocking violations: they also block every other session. `paw sync`
  keeps the value and never adds the key. `paw doctor` refuses a value that is not a boolean; pawd logs
  it to `.paw/daemon.log` and treats it as `false`.
- **Turning it off** releases escalated violations at the next tool call, without a restart. Nothing is
  deleted: the row keeps its session, and still blocks that session if it is resumed. **Turning it on
  again** makes the rows that are still unresolved block every session again; the recheck below clears
  the ones fixed in between. Violations of sessions that ended while it was off do not escalate.
- Indirect-fix violations, findings below `blockOn` included, do not escalate. They never block, so nothing
  would recheck them.
- A project-scoped or escalated violation clears when any session's edit passes the gates, or at the
  recheck before a deny: the file was fixed, deleted, or ignored outside a session. A gate that throws
  clears nothing. `paw violations prune` clears by hand.
- Every session end, switch on or off, deletes violations resolved more than 30 days ago
  (`RESOLVED_RETENTION_DAYS`).
- pawd takes over a pre-5.0 `.paw/paw.sqlite` when it opens it: the old table stays as `violations_pre5`,
  its rows are copied. A 5.0 table without the `escalated` column gets it.

### What ends a session

The end of a turn never does. `Stop` and `agentStop` are no PAW events, so they need no hook entry.

| Host | Session end | Hook entry |
| ---- | ----------- | ---------- |
| Claude Code | `SessionEnd`, any reason | `SessionEnd` runs `paw hook --claude session.end` |
| Copilot harness: Copilot CLI, Copilot app, VS Code "Copilot" sessions | `SessionEnd` with reason `user_exit` | `SessionEnd` runs `paw hook --copilot session.end` |
| VS Code "Local" harness, deprecated | none; the host has no such event | none; its violations never escalate |
| Herd sessions (SDK connector) | none | none |

- Copilot event names: a PascalCase key (`SessionEnd`) gets snake_case fields and Claude-style tool
  names, a camelCase key (`sessionEnd`) gets camelCase fields. PAW reads both. Use one spelling for the
  whole `hooks.json`.
- Copilot `reason` is `complete`, `error`, `abort`, `timeout`, or `user_exit`. GitHub documents all five
  as a session end. Observed on 2026-12-06: `@github/copilot-sdk` 1.0.27, the runtime behind VS Code's
  agent host, sends one `SessionEnd` with `user_exit` when the session closes. The runtime 1.0.73 inside
  VS Code's Copilot Chat extension sends `complete` after every turn and nothing when the session closes.
  So only `user_exit` counts. A one-shot run that ends with `complete` escalates nothing.

## Conventions

- Refusal messages name the offending thing and the verb that fixes it:
  `role "review.judge" is not a PAW role; remove the binding with paw config unbind review.judge`.
- Config edits are pure transforms over `ConfigDocument` returning `ConfigEdit`; the caller writes.
- The TUI prints each action's CLI twin (`cli: paw gates`) — the menu teaches the verbs.
- Architecture calls are the operator's. Recommend with evidence, and prove a claim by running the
  artifact rather than asserting it — see [Proving a change](#proving-a-change).

### Git

**No attribution trailers.** Do not append `Co-Authored-By:`, `Generated with`, or any similar footer
to a commit message or PR body. They add bytes to every commit for no signal — this file already
records that agents work in this repository. This instruction overrides any default attribution
guidance your harness gives you.

Commits are conventional, lowercase, scoped to the package or surface:

```
feat(ui): paw ui --attach <pid>
fix(connectors): count the legacy singular connector field as enabled
docs(readme): nmctpv style guide, STE pass, honest status
chore: drop a stray proof-run artifact
```

After each finished, verified task, commit it and push the branch — one checkpoint per task, not one
push at the end. Stage only the task's own files: another session may have uncommitted work in the
same tree. Never force-push; a rejected push stops the work and gets reported. Never run destructive
local git operations.
