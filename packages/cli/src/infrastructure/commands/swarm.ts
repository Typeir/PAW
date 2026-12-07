/**
 * PAW CLI — swarm command
 *
 * @fileoverview `paw swarm doctor|show|run`: validate plan, print member brief,
 * or dispatch plan against deterministic fake model (or live provider under
 * `--live`). `run` creates every declared target before a live dispatch — the
 * SDK `edit` tool modifies existing files only — and proves each one landed
 * afterwards; a live run held to gates also fails members whose files hold
 * open violations in the enforcement pawd's store. Provide helpers shared with the `ui` command: plan loading,
 * `--context` expansion, fake registry.
 *
 * @module @paw/cli/infrastructure/commands/swarm
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildRegistry,
  composeBrief,
  dispatchSwarm,
  doctorPlanWithBinding,
  judgeViolations,
  openTargetLedger,
  type MemberProofState,
  type ModelCapabilities,
  type ModelPort,
  type PlanBinding,
  type RoleRegistry,
  type SwarmPlan,
} from '@paw/core';
import { createNodeFileReader, createNodeFs } from '@paw/adapters';
import {
  COPILOT_SLIM_SECTIONS,
  enforcementViolations,
  liveHerdBinding,
  openLiveHerd,
  postRunReport,
  probeConsoleEndpoint,
  readConsoleEndpoint,
  walkFiles,
  type LiveSdkRegistry,
} from '@paw/daemon';
import { createHerdWriter } from '../../application/herdWriter.js';
import { ensurePawd } from './pawd.js';
import {
  concurrencyFrom,
  maxTokensFrom,
  parseArgs,
  resolveContext,
  splitPatterns,
  withContext,
} from '../../domain/context.js';
import {
  formatBrief,
  formatHerd,
  formatPlanDoctor,
  formatProof,
} from '../../domain/format.js';

/**
 * Capabilities fake or noop model advertise: everything on, cost trivial.
 */
export const FULL_CAPS: ModelCapabilities = {
  contextTokens: 200_000,
  maxOutputTokens: 32_000,
  tools: true,
  structuredOutput: true,
  reasoning: true,
  vision: true,
  costClass: 'trivial',
};

/**
 * Import swarm plan module. Throw when module export no plan.
 *
 * @param {string} path - Path to `.swarm.mjs` plan.
 * @returns {Promise<SwarmPlan<unknown>>} The plan.
 */
export async function loadPlan(path: string): Promise<SwarmPlan<unknown>> {
  const mod = (await import(pathToFileURL(resolve(path)).href)) as {
    default?: SwarmPlan<unknown>;
    plan?: SwarmPlan<unknown>;
  };
  const plan = mod.default ?? mod.plan;
  if (!plan || typeof plan.brief !== 'function') {
    throw new Error(`"${path}" does not export a swarm plan`);
  }
  return plan;
}

/**
 * Expand `--context` value relative to the current working directory. Walk
 * the repo with daemon's `walkFiles`; globs resolve only to files inside
 * the repo.
 *
 * @param {string | undefined} value - Raw `--context` value, if given.
 * @returns {Promise<string[]>} Resolved paths.
 */
export async function resolveContextArg(value: string | undefined): Promise<string[]> {
  const patterns = splitPatterns(value);
  if (patterns.length === 0) {
    return [];
  }
  const listing = await walkFiles(process.cwd());
  return resolveContext(
    patterns,
    listing.filter((entry) => entry.isFile).map((entry) => entry.path),
  );
}

/**
 * Open a live herd for the working directory with its pawd up, so every member
 * session runs under that pawd's hooks.
 *
 * @param {SwarmPlan<unknown>} plan - Plan being run.
 * @param {boolean} gates - False runs members with no gates; the secrets rule still applies.
 * @returns {Promise<LiveSdkRegistry>} Registry and close hook.
 */
export async function openPolicedHerd(
  plan: SwarmPlan<unknown>,
  gates: boolean,
): Promise<LiveSdkRegistry> {
  await ensurePawd(process.cwd());
  return openLiveHerd(plan, process.cwd(), { gates });
}

/**
 * Proof states that make `swarm run` exit 1.
 */
export const FAILING_PROOFS: ReadonlySet<MemberProofState> = new Set(['unproved', 'violating', 'failed']);

/**
 * Notice printed when a live herd runs with gates off.
 */
export const GATES_OFF_NOTICE =
  "gates off · members are not held to the repo's gates · the secrets rule still applies";

/**
 * Build registry binding plan role to deterministic fake model.
 *
 * @param {SwarmPlan<unknown>} plan - Plan being run.
 * @returns {RoleRegistry} The registry.
 */
export function fakeRegistryFor(plan: SwarmPlan<unknown>): RoleRegistry {
  const model: ModelPort = {
    complete: async (req) => ({
      content: `ran: ${req.prompt.split('\n')[0]}`,
      inputTokens: req.prompt.length,
      outputTokens: 1,
    }),
  };
  return buildRegistry(
    { models: { fake: FULL_CAPS }, roles: { [plan.role]: 'fake' } },
    () => model,
  );
}

/**
 * Model a live run would bind to, resolved without opening the runtime, so the
 * plan doctor can judge the role before a 159 MB runtime spawn. Null outside
 * `--live`: the fake model satisfies every role, so checking it proves nothing.
 *
 * @param {boolean} live - Whether the run targets the live provider.
 * @returns {Promise<PlanBinding | null>} The binding, or null when not live.
 */
export async function planBinding(live: boolean): Promise<PlanBinding | null> {
  return live ? await liveHerdBinding(process.cwd()) : null;
}

/**
 * Run `swarm` subcommand.
 *
 * @param {string[]} rest - Words after `swarm`.
 * @param {(lines: string[]) => void} print - Line printer.
 * @returns {Promise<number>} Exit code: 0 when ok, 1 when the plan is refused, a member did not produce the file it declared, or a member's model call failed.
 */
export async function runSwarm(
  rest: string[],
  print: (lines: string[]) => void,
): Promise<number> {
  const args = parseArgs(rest, ['context', 'concurrency', 'max-tokens']);
  const live = args.flags.has('live');
  const full = args.flags.has('full');
  const gates = !args.flags.has('no-gates');
  const [sub, planPath, memberArg] = args.positional;
  const plan = await loadPlan(planPath);
  if (sub === 'doctor') {
    const findings = doctorPlanWithBinding(plan, await planBinding(live));
    print(formatPlanDoctor(plan.name, findings));
    return findings.every((f) => f.ok) ? 0 : 1;
  }
  if (sub === 'show') {
    const attached = await resolveContextArg(args.values.get('context'));
    const member = Number(memberArg);
    const prompt = await composeBrief(
      withContext(plan, attached),
      member,
      createNodeFileReader(process.cwd()),
    );
    print(formatBrief(plan, member, prompt));
    return 0;
  }
  if (sub === 'run') {
    const binding = await planBinding(live);
    const findings = doctorPlanWithBinding(plan, binding);
    if (!findings.every((f) => f.ok)) {
      print(formatPlanDoctor(plan.name, findings));
      return 1;
    }
    const attached = await resolveContextArg(args.values.get('context'));
    if (attached.length > 0) {
      print([`attaching ${attached.length} file(s) to every brief: ${attached.join(', ')}`]);
    }
    // A resident console daemon shows this herd. The recorded endpoint is
    // probed once — local HTTP, costs nothing — and every dispatch event is
    // reported to it fire-and-forget; no daemon, no reporting.
    const recorded = readConsoleEndpoint(process.cwd());
    const console_ =
      recorded !== null && (await probeConsoleEndpoint(recorded)) ? recorded : null;
    const runAt = new Date().toISOString();
    const runId = runAt.slice(11, 19).replace(/:/g, '-');
    if (console_ !== null) {
      print([`reporting this herd to the console pawd (pid ${console_.pid}) serves`]);
    }
    const report =
      console_ === null
        ? undefined
        : (event: unknown): void => {
            void postRunReport(console_, {
              id: runId,
              at: runAt,
              event: event as never,
            });
          };
    const ledger = openTargetLedger(plan, createNodeFs());
    await ledger.snapshot();
    if (live) {
      const made = await ledger.createPlaceholders();
      if (made.length > 0) {
        print([
          `pre-created ${made.length} placeholder target(s) — the edit tool cannot create files`,
        ]);
      }
    }
    if (live && !gates) {
      print([GATES_OFF_NOTICE]);
    }
    const { registry, close } = live
      ? await openPolicedHerd(plan, gates)
      : { registry: fakeRegistryFor(plan), close: async () => {} };
    try {
      const writer = live ? null : createHerdWriter(plan, createNodeFs(), existsSync);
      const result = await dispatchSwarm(withContext(plan, attached), {
        registry,
        files: createNodeFileReader(process.cwd()),
        concurrency: concurrencyFrom(args),
        maxOutputTokens: maxTokensFrom(args),
        onProgress:
          writer || report
            ? (event) => {
                report?.(event);
                return writer?.onProgress(event);
              }
            : undefined,
        systemBaseline: live && !full ? COPILOT_SLIM_SECTIONS : undefined,
      });
      print(formatHerd(result));
      if (writer) {
        const wrote = writer.written();
        print([
          wrote.length === 0
            ? 'wrote nothing — the plan declares no expectFiles'
            : `wrote ${wrote.length} file(s), first ${wrote[0]}`,
        ]);
      } else {
        print(['live herd: members edited their files in place through the agent tools']);
      }
      const proved = await ledger.prove(result.outcomes, writer ? writer.written() : []);
      const open = live && gates ? await enforcementViolations(process.cwd())() : [];
      if (open === null) {
        print(['open violations not checked: no enforcement daemon answers for this repository']);
      }
      const proofs = judgeViolations(proved, open ?? []);
      print(formatProof(proofs));
      const produced = proofs.every((proof) => !FAILING_PROOFS.has(proof.state));
      return result.released && produced ? 0 : 1;
    } finally {
      await close();
    }
  }
  throw new Error(`unknown swarm subcommand "${sub ?? '(none)'}"`);
}
