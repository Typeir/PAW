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
`.pawignore` matches, and the violation set before calling it. Its order is deliberate; do not
reorder it:

1. **Secrets first.** A tool touching `.env` is denied even when read-only. Credentials must never
   enter model context.
2. Exempt (read-only) tools are otherwise always allowed.
3. No unresolved violations → allow.
4. Every targeted path `.pawignore`d → allow.
5. **The fix path.** Touching a file that has a direct violation is always allowed — otherwise the
   agent could never repair what it broke.
6. Only indirect-fix violations remain → allow **with a nudge** in `additionalContext`.
7. Otherwise a direct violation exists elsewhere → deny, naming the files.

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

- A tool that does not start, times out, prints something unexpected, or fails without a finding is a
  `gate-error`, which is critical. Findings on files the gate was not given are dropped.
- **`detached: true`** runs a gate after the hook has answered. Its findings are project-scoped and
  never block a tool, whatever their severity; `paw gates` waits for it and counts them in full.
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
   code with no untestable branch over an exclusion — e.g. a required `requires: []` field rather
   than an optional one needing `?? []` at every call site.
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
  `git init`, a `.paw/config.json`, and the fixtures the change needs — a gate in `.paw/gates/`, a
  `.paw/tasks.json`, a module from `paw modules install <id> --from <local git repo>`. Delete it
  when done.
- **Hooks.** Pipe a complete host payload into `paw hook --<host> <event>` **from bash**. Include
  the event-name field (`hook_event_name` for Claude Code, `hookEventName` for Copilot); without
  it the connector places nothing and the call allows. Windows PowerShell 5.1 corrupts JSON piped
  into a native process — PAW reads `{}` and allows everything, which looks like a broken rule.
- **pawd.** `paw hook` starts pawd for the repository it runs in; `paw daemon stop` from that
  repository stops it. Autostart re-runs `process.argv[1]` with `__pawd`, so a script that calls
  `ensurePawd` spawns itself, not pawd — start pawd with one `paw hook` call first.
- **Agent behaviour.** To prove an agent sees and uses something — a skill a module places, the
  context a hook injects — run a headless agent session in the scratch repository, restrict its
  tools to the command under test, and read its tool calls. Claude Code:
  `claude -p "<task>" --allowedTools "Bash(paw tasks:*)" --output-format stream-json --verbose`.
  It spends tokens: keep the prompt small and `--max-turns` low.
- **Live model path, no tokens.** `PAW_SDK_LIVE=1 npx vitest run test/model/sdkModel.integration.test.ts`
  in `packages/daemon` runs the real Copilot runtime against a stub model, herd hooks included.
- **Egress gate.** `PAW_SDK_LIVE=1 npx vitest run test/integration/egress.integration.test.ts` in
  `packages/daemon` (Windows) proves every model request leaves through PAW egress and no member
  built-in reaches the network outside it. Run it before changing the `@github/copilot-sdk` pin;
  a built-in the sweep has not probed fails the run until it gets sweep arguments or a denial in
  `copilotTools.ts`. Shared stubs live in `test/support/`.
- **Backend against a real tracker.** `npm run test:live` in `packages/openproject` runs the module
  against OpenProject from `test/live/compose.yaml` (Docker; `127.0.0.1:18081`; first boot about
  four minutes; the container is left running). Each run seeds and deletes its own projects. No
  other gate runs it. For the CLI path, `paw tasks sync` in a scratch repository whose
  `.paw/openproject.backend.env` points at that instance.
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

## Ignoring files and findings

`paw gates`, the TUI, and pawd share one implementation: `pawIgnoreMatcher` and `applyIgnores` in
core, called from `executeGates` in `@paw/adapters`. pawd also uses the matcher for `tool.pre`.

- **`.pawignore`** at the repository root: one glob per line, `#` comments. A line that matches a
  directory covers everything below it, so `dir`, `dir/`, and `dir/*` all cover nested files. A name
  without an inner `/` matches at any depth; a pattern with one is anchored at the root. `!` is not
  supported. `.paw`, `.git`, `node_modules`, `dist`, `coverage`, and `.next` are always skipped.
- An ignored file reaches no gate except the secrets gate. Its recorded violations stop
  blocking, unless the secrets gate still reports them.
- **The secrets gate** is the gate with id `secrets`. `.pawignore` and the built-in skips do not apply
  to it: it gets every given file that git does not ignore, tracked files in `.paw/` included. A file
  that is tracked or staged is never git-ignored. Files in a submodule follow the submodule's rules.
  Where git gives no answer, the built-in skips apply.
- **Directives** in a block, MDX, or HTML comment: `paw:gate:{id}[:{rule}] ignore` for the whole
  file, `ignore-nextline` for the next line. `*` matches any gate or rule. They never
  apply to `gate-error`. They work for the secrets gate too.
- The `.env` denial in `tool.pre` is not a gate and is not affected by either form.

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
  `connector "taiga" requires module paw-agile; enable it with paw modules enable paw-agile`.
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

## In flight — not canon

`packages/agile`, `packages/openproject`, and the **modules** layer (a federated dependency that
backend connectors require) are new and under operator-directed development. They work and are
covered, but their contracts still move: do not treat `ModuleResolverPort`, `WorkModelPort`,
`BackendModulePort`, `BACKEND_SYNC`, or the `paw-agile` task graph as stable API,
and do not read `docs/15-connectors-and-the-local-clone.md` as shipped behaviour — it is an operator
draft that predates the module layer.

- `packages/agile` is the source of `github.com/Typeir/paw-agile`. Publish a change with
  `git subtree push --prefix=packages/agile https://github.com/Typeir/paw-agile.git main`; never
  edit that repository directly.
- `packages/openproject` is the first backend module and is the source of
  `github.com/Typeir/paw-openproject`, which is not published yet; publishing it needs the operator.
  It owns `op-<id>` tasks in `.paw/tasks.json`; its sidecar `.paw/openproject.sync.json` holds the
  delta cursor.
- A module's `skills/<name>/` folders are agent skills. `paw modules install` copies them into the
  consuming repository's `.claude/skills/` and keeps them out of its git history.
- Backend adapters (Rally, Taiga) are written from public documentation only. Never commit a
  vendor's private specification, a tenant's schema or custom field names, or payloads captured from
  a real workspace. Tenant mapping and credentials live in the consuming repository's `.paw/`
  configuration; test fixtures are hand-written.
