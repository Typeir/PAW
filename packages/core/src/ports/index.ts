/**
 * PAW Core Ports
 *
 * @fileoverview Hexagonal ports `@paw/core` own — interfaces only. Every
 * side effect PAW do sit behind one: core define interface, driven
 * adapter in `packages/adapters/*` implement it, consumer wire adapter to
 * port at composition root. No runtime implementation here; coverage gate
 * exclude `src/ports/**`. Ports grow as use-cases migrate.
 *
 * @module @paw/core/ports
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { ConfigDocument } from '../domain/config.js';
import type { PawEvent, PawEventType, PawResponse } from '../domain/event.js';
import type { HealthReport } from '../domain/gate.js';
import type { LintFinding } from '../domain/linters.js';
import type { Violation } from '../domain/violation.js';
import type { WorkGraphView, WorkTaskDetail } from '../domain/workModel.js';

/**
 * The driving adapter that connects PAW to a specific host (Copilot SDK,
 * Copilot CLI, VS Code extension, future Anthropic or Codex runtime) through
 * translation. Turn host native payload into canonical {@link PawEvent},
 * and canonical {@link PawResponse} back into host native output. PAW
 * loop never see host; different connector swap hosts, config pick.
 *
 * @interface HostConnector
 * @property {string} name - Connector id, matched against `PawConfig.connector`.
 * @property {readonly string[]} readOnlyTools - Host tool names that never write; enforcement never blocks them over a violation. A secret path still blocks them.
 * @property {(type: PawEventType) => (string | null)} eventName - Host native name for canonical event (e.g. `tool.pre` → `PreToolUse`), or null when host have no such event.
 * @property {(raw: unknown) => (PawEvent | null)} toEvent - Translate host payload to canonical event, or null when payload not PAW-relevant.
 * @property {(response: PawResponse, type: PawEventType) => unknown} fromResponse - Translate canonical response to host native output shape for the event that fired. Hosts that tag their output with the event name need `type` to tag it right.
 */
export interface HostConnector {
  readonly name: string;
  readonly readOnlyTools: readonly string[];
  eventName(type: PawEventType): string | null;
  toEvent(raw: unknown): PawEvent | null;
  fromResponse(response: PawResponse, type: PawEventType): unknown;
}

/**
 * Persistence for violations. Implementations: native SQLite binding, WASM
 * one where that binding blocked, in-memory fake for tests — swapping is
 * one adapter. Narrow to violations; other persisted concerns get own
 * port, see {@link ConfigPort}.
 *
 * @interface StorePort
 * @property {(sessionId: string | null, withEscalated?: boolean) => Promise<Violation[]>} unresolvedFor - Unresolved violations of session, plus project-scoped ones; with `withEscalated`, plus escalated ones of every session.
 * @property {(violations: readonly Violation[], sessionId: string | null, escalated?: boolean) => Promise<void>} raise - Record new violations for file within session, escalated from the start when asked.
 * @property {(filePath: string, sessionId: string | null) => Promise<number>} resolveForFile - Mark file violations of session resolved; null means project-scoped and escalated ones. Return number cleared.
 * @property {(ids: readonly number[]) => Promise<number>} resolve - Mark these violations resolved; return how many were unresolved.
 * @property {() => Promise<Violation[]>} outstanding - Every unresolved violation across all sessions; operator whole-repo view.
 * @property {(filePath: string | null) => Promise<number>} prune - Resolve outstanding violations across all sessions: one file when path given, otherwise all; return number cleared.
 * @property {(sessionId: string) => Promise<number>} escalate - Mark session unresolved direct violations escalated; return number marked. They keep their session.
 * @property {(days: number) => Promise<number>} purgeResolved - Delete violations resolved more than this many days ago; return number deleted.
 */
export interface StorePort {
  unresolvedFor(sessionId: string | null, withEscalated?: boolean): Promise<Violation[]>;
  raise(
    violations: readonly Violation[],
    sessionId: string | null,
    escalated?: boolean,
  ): Promise<void>;
  resolveForFile(filePath: string, sessionId: string | null): Promise<number>;
  resolve(ids: readonly number[]): Promise<number>;
  outstanding(): Promise<Violation[]>;
  prune(filePath: string | null): Promise<number>;
  escalate(sessionId: string): Promise<number>;
  purgeResolved(days: number): Promise<number>;
}

/**
 * Run project quality gates against set of files; return report the
 * detector reason over. Discovery, dynamic loading, context building, and
 * per-gate execution the adapter concern (legacy `pawGates` +
 * `gateContext`, ported). Bound to project root at composition root;
 * callers pass paths alone.
 *
 * @interface GateRunner
 * @property {(relativePaths: readonly string[]) => Promise<HealthReport>} runForFiles - Run every applicable gate against these project-relative paths.
 */
export interface GateRunner {
  runForFiles(relativePaths: readonly string[]): Promise<HealthReport>;
}

/**
 * Run the gates that declare `detached`, which a hook does not wait for.
 *
 * @interface DetachedGates
 * @property {() => Promise<readonly string[]>} detachedIds - Ids of the detached gates; empty when the project has none.
 * @property {(relativePaths: readonly string[]) => Promise<HealthReport>} runDetached - Run them against these project-relative paths.
 */
export interface DetachedGates {
  detachedIds(): Promise<readonly string[]>;
  runDetached(relativePaths: readonly string[]): Promise<HealthReport>;
}

/**
 * Run the enabled linter connectors against files a tool just changed.
 * Findings become deferred violations, so a linter never denies a tool. Which
 * connectors are enabled, how each one executes, and what to do with a
 * whole-project tool too slow for the hook budget are all adapter concerns;
 * this port answers only with the findings ready now.
 *
 * @interface LinterRunner
 * @property {(relativePaths: readonly string[]) => Promise<readonly LintFinding[]>} runForFiles - Findings available now for these project-relative paths.
 */
export interface LinterRunner {
  runForFiles(relativePaths: readonly string[]): Promise<readonly LintFinding[]>;
}

/**
 * Persisted key-value settings that outlive process and belong to project
 * — foremost an enforcement override — persist across unrelated hook
 * invocations. Exclude engine choice, must be readable before store opens.
 *
 * @interface ConfigPort
 * @property {(key: string) => Promise<string | null>} getConfig - Read setting, or null when unset.
 * @property {(key: string, value: string) => Promise<void>} setConfig - Write setting, replace any current value.
 */
export interface ConfigPort {
  getConfig(key: string): Promise<string | null>;
  setConfig(key: string, value: string): Promise<void>;
}

/**
 * Read and write repo `.paw/config.json` document whole. Bound to repo at
 * composition root. The one seam through which binding edit reach disk.
 *
 * @interface ConfigDocumentPort
 * @property {() => Promise<ConfigDocument>} read - Parse current document; repo with none reads as empty document.
 * @property {(config: ConfigDocument) => Promise<void>} write - Replace document on disk.
 */
export interface ConfigDocumentPort {
  read(): Promise<ConfigDocument>;
  write(config: ConfigDocument): Promise<void>;
}

/**
 * Most recent consumer routes, persisted for one console overall. A
 * route is repository the console scoped to; hold last few. Bound to
 * `$PAW_HOME` at composition root; console global.
 *
 * @interface RecentRoutesPort
 * @property {() => Promise<string[]>} list - Recent routes, newest first; empty when none recorded.
 * @property {(route: string) => Promise<string[]>} record - Promote route to front and persist; return new list.
 * @property {(route: string) => Promise<string[]>} remove - Forget route and persist; return new list.
 */
export interface RecentRoutesPort {
  list(): Promise<string[]>;
  record(route: string): Promise<string[]>;
  remove(route: string): Promise<string[]>;
}

/**
 * Spawn and manage child processes, cross-platform. Wrap Windows/POSIX
 * detach divergence.
 *
 * @interface ProcessPort
 * @property {(command: string, args: readonly string[], opts?: ProcessRunOptions) => Promise<ProcessResult>} run - Run command to completion.
 * @property {(command: string, args: readonly string[], opts?: ProcessRunOptions) => Promise<number>} spawnDetached - Spawn detached, unref'd child that outlive this process; return pid.
 */
export interface ProcessPort {
  run(
    command: string,
    args: readonly string[],
    opts?: ProcessRunOptions,
  ): Promise<ProcessResult>;
  spawnDetached(
    command: string,
    args: readonly string[],
    opts?: ProcessRunOptions,
  ): Promise<number>;
}

/**
 * Options for {@link ProcessPort} invocation.
 *
 * @interface ProcessRunOptions
 * @property {string} [cwd] - Working directory for child.
 * @property {Readonly<Record<string, string | undefined>>} [env] - Environment for child; default to parent.
 * @property {number} [timeoutMs] - Kill child after this many milliseconds.
 */
export interface ProcessRunOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs?: number;
}

/**
 * Outcome of {@link ProcessPort.run}.
 *
 * @interface ProcessResult
 * @property {string} stdout - Captured standard output.
 * @property {string} stderr - Captured standard error.
 * @property {number} code - Process exit code.
 */
export interface ProcessResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
}

/**
 * Read file text. The one seam through which swarm attached context
 * enter prompt: plan declare paths purely (`contextFiles`), the
 * application resolve them through this port at dispatch. Fail loud per
 * CONSTRAINTS.md Constraint 3; path that cannot read reject.
 *
 * @interface FileReaderPort
 * @property {(path: string) => Promise<string>} read - File text; reject when it cannot read.
 */
export interface FileReaderPort {
  read(path: string): Promise<string>;
}

/**
 * Read and write filesystem, for one flow that change it: attach
 * PAW to repository. Separate from {@link FileReaderPort}.
 *
 * @interface FileSystemPort
 * @property {(path: string) => Promise<string>} readText - Read file, or `''` when it not exist.
 * @property {(path: string, content: string) => Promise<void>} writeText - Write file, create or overwrite it.
 * @property {(path: string, content: string) => Promise<void>} appendText - Append to file, create it if absent.
 * @property {(dir: string) => Promise<void>} ensureDir - Create directory and parents if needed.
 * @property {(path: string) => Promise<void>} setExecutable - Set executable bit; no-op where platform got none.
 */
export interface FileSystemPort {
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  appendText(path: string, content: string): Promise<void>;
  ensureDir(dir: string): Promise<void>;
  setExecutable(path: string): Promise<void>;
}

/**
 * List and remove files, for one flow that deletes: prune pre-5.0 leftovers
 * from `.paw/`. Separate from {@link FileSystemPort}.
 *
 * @interface FileTreePort
 * @property {(dir: string) => Promise<readonly string[]>} listFiles - Files under directory, recursive, relative to it, `/`-separated; empty when it not exist. Links not followed.
 * @property {(path: string) => Promise<void>} removeFile - Delete file; no-op when it not exist.
 * @property {(dir: string) => Promise<void>} removeEmptyDir - Delete directory when empty; no-op when it not exist or holds anything.
 */
export interface FileTreePort {
  listFiles(dir: string): Promise<readonly string[]>;
  removeFile(path: string): Promise<void>;
  removeEmptyDir(dir: string): Promise<void>;
}

/**
 * Provider credentials. Never log, never echo, never return material to
 * any caller outside daemon model layer. Backends: OS keychain, encrypted
 * vault, external manager — see 13-decision-keyring.
 *
 * @interface SecretPort
 * @property {() => Promise<boolean>} available - Whether material can read right now (keychain reachable, vault unlocked).
 * @property {(name: string, value: string) => Promise<void>} set - Store or replace secret under stable name.
 * @property {(name: string) => Promise<string | null>} get - Retrieve material; only daemon model layer may call this.
 * @property {(name: string) => Promise<void>} remove - Remove secret.
 * @property {() => Promise<ReadonlyArray<{ name: string; fingerprint: string; updatedAt: string }>>} list - Names and non-sensitive metadata for display; never material.
 */
export interface SecretPort {
  available(): Promise<boolean>;
  set(name: string, value: string): Promise<void>;
  get(name: string): Promise<string | null>;
  remove(name: string): Promise<void>;
  list(): Promise<
    ReadonlyArray<{ name: string; fingerprint: string; updatedAt: string }>
  >;
}

/**
 * Inference, provider-agnostic. Resolved role hand model layer one of
 * these; credential fetch through {@link SecretPort} at egress, never
 * held by caller. Adapters: copilot-sdk, openai-compatible, ollama.
 *
 * @interface ModelPort
 * @property {(request: ModelRequest) => Promise<ModelResponse>} complete - Run single completion.
 */
export interface ModelPort {
  complete(request: ModelRequest): Promise<ModelResponse>;
}

/**
 * Single model completion request.
 *
 * @interface ModelRequest
 * @property {string} model - Provider-local model id to run.
 * @property {string} prompt - Full prompt to send.
 * @property {number} [maxOutputTokens] - Cap on generated tokens.
 * @property {readonly string[]} [availableTools] - Canonical tool names agent may use; undefined leave port on role default. Port map these to own SDK tool names.
 * @property {Readonly<Record<string, string>>} [systemSections] - Resolved system-prompt sections (id → content) member run with; undefined/empty leave port on model own system prompt. Port map these to system-message.
 */
export interface ModelRequest {
  readonly model: string;
  readonly prompt: string;
  readonly maxOutputTokens?: number;
  readonly availableTools?: readonly string[];
  readonly systemSections?: Readonly<Record<string, string>>;
}

/**
 * Single model completion response.
 *
 * @interface ModelResponse
 * @property {string} content - Generated text.
 * @property {number} inputTokens - Tokens consumed by prompt.
 * @property {number} outputTokens - Tokens generated.
 */
export interface ModelResponse {
  readonly content: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/**
 * Everything PAW say, independent of how shown. `cli`, `tui`, and `gui`
 * are driving adapters that render this; one daemon backs three interfaces
 * (11-decision-electron-twin).
 *
 * @interface PresenterPort
 * @property {(message: string) => void} info - Emit informational line.
 * @property {(message: string) => void} success - Emit success line.
 * @property {(message: string) => void} warn - Emit warning line.
 * @property {(message: string) => void} error - Emit error line.
 * @property {(rows: ReadonlyArray<Readonly<Record<string, string | number>>>) => void} table - Emit table, one row per line.
 */
export interface PresenterPort {
  info(message: string): void;
  success(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  table(
    rows: ReadonlyArray<Readonly<Record<string, string | number>>>,
  ): void;
}

/**
 * Monotonic time, injected. Make time-dependent logic (staleness, heartbeats)
 * deterministic in tests. Real adapter wrap `Date.now`.
 *
 * @interface ClockPort
 * @property {() => number} now - Current time in milliseconds since epoch.
 */
export interface ClockPort {
  now(): number;
}

/**
 * Locates a federated module's package by specifier. Where a specifier
 * resolves from is the adapter's choice.
 *
 * @interface ModuleResolverPort
 * @property {(specifier: string) => Promise<{ resolved: boolean; detail: string }>} resolve - Whether the specifier resolves, and where it resolved to or why it did not.
 */
export interface ModuleResolverPort {
  resolve(
    module: { readonly id: string; readonly specifier: string },
  ): Promise<{ readonly resolved: boolean; readonly detail: string }>;
}

/**
 * What a work-model module supplies. The module owns the graph; a caller hands
 * over a document and receives rendered rows.
 *
 * @interface WorkModelPort
 * @property {(document: string, field: string) => WorkGraphView} view - Whole graph from a document.
 * @property {(document: string, id: string, field: string) => WorkTaskDetail | null} detail - One task with everything connected to it, or null when the document has no such task.
 */
export interface WorkModelPort {
  view(document: string, field: string): WorkGraphView;
  detail(document: string, id: string, field: string): WorkTaskDetail | null;
}

/**
 * A GET-only fetch a backend module reaches its tracker with; the global `fetch` satisfies it.
 */
export type BackendFetch = (
  url: string,
  init: { readonly headers: Readonly<Record<string, string>> },
) => Promise<{ readonly status: number; text(): Promise<string> }>;

/**
 * Inputs to one backend sync: file texts the caller read, blank for a missing file.
 *
 * @interface BackendSyncInput
 * @property {string} env - Backend env file text.
 * @property {string} state - Sync sidecar text.
 * @property {string} document - Task document text.
 * @property {boolean} full - Force a full sweep.
 * @property {BackendFetch} fetch - Fetch to reach the tracker with.
 */
export interface BackendSyncInput {
  readonly env: string;
  readonly state: string;
  readonly document: string;
  readonly full: boolean;
  readonly fetch: BackendFetch;
}

/**
 * Outcome of one backend sync: texts for the caller to write, or why nothing is written.
 */
export type BackendSyncResult =
  | {
      readonly ok: true;
      readonly document: string;
      readonly state: string;
      readonly mode: 'full' | 'delta';
      readonly pulled: number;
      readonly removed: number;
      readonly refusals: readonly string[];
    }
  | { readonly ok: false; readonly reason: string };

/**
 * What a backend module supplies: the repository-relative files it reads and writes, and one sync
 * over their texts. The module holds no I/O beyond the fetch it is given.
 *
 * @interface BackendModulePort
 * @property {{ env: string; state: string; tasks: string }} files - Env, sidecar, and task document paths.
 * @property {(input: BackendSyncInput) => Promise<BackendSyncResult>} sync - One sync.
 */
export interface BackendModulePort {
  readonly files: { readonly env: string; readonly state: string; readonly tasks: string };
  sync(input: BackendSyncInput): Promise<BackendSyncResult>;
}
