/**
 * PAW Dispatch-Swarm Use-Case
 *
 * @fileoverview Run swarm plan. Validate it. Refuse release when doctor fail.
 * Resolve role to model through port. Then each member, apply resume and skip
 * before dispatch rendered brief. A plan `model` resolutor overrides the
 * role-bound model id per member; the request still carries the role-bound
 * output ceiling. Compose swarm domain, role registry, and {@link ModelPort}
 * through interfaces. Fail loud per CONSTRAINTS.md Constraint 3: plan that
 * fail doctor not released (`released: false` result). Role that resolve to
 * no model throw. A member whose model call rejects settles `failed` with the
 * rejection message; the other members keep running.
 *
 * @module @paw/core/application/dispatchSwarm
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import {
  composeSystemSections,
  doctorPlan,
  memberCount,
  modelOf,
  planKey,
  toolsOf,
  type DoctorFinding,
  type SwarmPlan,
} from '../domain/swarm.js';
import type { FileReaderPort } from '../ports/index.js';
import { composeBrief } from './composeBrief.js';
import { resolveModel, type RoleRegistry } from './roleRegistry.js';

/**
 * Outcome for one member of dispatched swarm.
 *
 * @interface MemberOutcome
 * @property {number} member - Zero-based member index.
 * @property {string} key - Member resume key.
 * @property {MemberState} state - It run, skip (resume or skip predicate), or its model call rejected.
 * @property {string} [content] - Model content when member run.
 * @property {string} [reason] - Rejection message; present only when `failed`.
 */
export interface MemberOutcome {
  readonly member: number;
  readonly key: string;
  readonly state: MemberState;
  readonly content?: string;
  readonly reason?: string;
}

/**
 * How a member settled: `done` ran, `skipped` never called the model, `failed`
 * called it and the call rejected (provider error, session timeout).
 */
export type MemberState = 'done' | 'skipped' | 'failed';

/**
 * Result of dispatching swarm.
 *
 * @interface DispatchResult
 * @property {boolean} released - False when doctor refuse plan.
 * @property {DoctorFinding[]} findings - Doctor findings, always populated.
 * @property {MemberOutcome[]} outcomes - One per member when released; empty when not.
 */
export interface DispatchResult {
  readonly released: boolean;
  readonly findings: DoctorFinding[];
  readonly outcomes: MemberOutcome[];
}

/**
 * What use-case need beyond the plan.
 *
 * @interface DispatchDeps
 * @property {RoleRegistry} registry - Role declarations and bindings. Resolve plan role to model.
 * @property {FileReaderPort} files - Read files member attach as context. Required. Caller decide how read files.
 * @property {(plan: SwarmPlan<A>, member: number) => (boolean | Promise<boolean>)} [skip] - Pre-dispatch filter. True skip member with no model call. May read files.
 * @property {(key: string) => boolean} [alreadyDone] - Resume predicate. True skip member whose key already complete.
 * @property {(event: DispatchEvent) => void | Promise<void>} [onProgress] - Called as each member start and settle. Awaited when return promise.
 * @property {number} [concurrency] - How many members in flight at once. Default {@link DEFAULT_CONCURRENCY}. Value below one treat as one.
 * @property {number} [maxOutputTokens] - Per-run override of bound model output ceiling. Every member request carry this. Undefined leave each member on model default.
 * @property {Readonly<Record<string, string>>} [systemBaseline] - Port slim system-prompt section defaults. Compose with each plan `system` override at dispatch. Undefined leave members on model own system prompt.
 */
export interface DispatchDeps<A> {
  readonly registry: RoleRegistry;
  readonly files: FileReaderPort;
  readonly skip?: (plan: SwarmPlan<A>, member: number) => boolean | Promise<boolean>;
  readonly alreadyDone?: (key: string) => boolean;
  readonly onProgress?: (event: DispatchEvent) => void | Promise<void>;
  readonly concurrency?: number;
  readonly maxOutputTokens?: number;
  readonly systemBaseline?: Readonly<Record<string, string>>;
}

/**
 * Default members in flight when caller not specify. Bounded to cap concurrent
 * connections to provider.
 */
export const DEFAULT_CONCURRENCY = 8;

/**
 * Message a rejected model call settles its member with.
 *
 * @param {unknown} err - What the model port rejected with.
 * @returns {string} The error's message, or the value as a string when it is not an Error.
 */
export function rejectionReason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Member progress, emitted as it happen. Throwing listener not caught; error
 * propagate. May return promise. Dispatcher await it before that member worker
 * take another. Caller persist each result as it land.
 *
 * @interface DispatchEvent
 * @property {'started' | 'settled'} phase - Member beginning or have finished.
 * @property {number} member - Zero-based member index.
 * @property {string} key - Member resume key.
 * @property {number} total - How many members plan have.
 * @property {MemberOutcome} [outcome] - How it finish. Present only on `settled`.
 */
export interface DispatchEvent {
  readonly phase: 'started' | 'settled';
  readonly member: number;
  readonly key: string;
  readonly total: number;
  readonly outcome?: MemberOutcome;
}


/**
 * Dispatch swarm plan and collect each member outcome.
 *
 * @param {SwarmPlan<A>} plan - Plan to run.
 * @param {DispatchDeps<A>} deps - Registry and optional skip/resume predicates.
 * @returns {Promise<DispatchResult>} Release verdict, doctor findings, and member outcomes.
 * @throws {Error} When plan role resolve to no model.
 */
export async function dispatchSwarm<A>(
  plan: SwarmPlan<A>,
  deps: DispatchDeps<A>,
): Promise<DispatchResult> {
  const findings = doctorPlan(plan);
  if (findings.some((f) => !f.ok)) {
    return { released: false, findings, outcomes: [] };
  }

  const handle = resolveModel(deps.registry, plan.role);
  if (handle === null) {
    throw new Error(
      `swarm "${plan.name}" cannot run: role "${plan.role}" resolved to no model`,
    );
  }

  const total = memberCount(plan);
  const slots = Math.max(1, Math.min(deps.concurrency ?? DEFAULT_CONCURRENCY, total));
  const settled = new Array<MemberOutcome | undefined>(total);

  /**
   * Record member outcome and notify watcher. Write at member index; members
   * finish out of order once more than one in flight.
   *
   * @param {MemberOutcome} outcome - How member finish.
   */
  const settle = async (outcome: MemberOutcome): Promise<void> => {
    settled[outcome.member] = outcome;
    await deps.onProgress?.({
      phase: 'settled',
      member: outcome.member,
      key: outcome.key,
      total,
      outcome,
    });
  };

  /**
   * Run one member to its outcome.
   *
   * @param {number} member - Zero-based member index.
   * @returns {Promise<void>} Settle when member have.
   */
  const runMember = async (member: number): Promise<void> => {
    const key = planKey(plan, member);
    await deps.onProgress?.({ phase: 'started', member, key, total });

    if (deps.alreadyDone?.(key) === true) {
      await settle({ member, key, state: 'skipped' });
      return;
    }
    if (deps.skip && (await deps.skip(plan, member))) {
      await settle({ member, key, state: 'skipped' });
      return;
    }
    const tools = toolsOf(plan, member);
    const sections = composeSystemSections(plan, member, deps.systemBaseline ?? {});
    const request = {
      model: modelOf(plan, member) ?? handle.modelId,
      prompt: await composeBrief(plan, member, deps.files),
      maxOutputTokens: deps.maxOutputTokens ?? handle.maxOutputTokens,
      ...(tools === undefined ? {} : { availableTools: tools }),
      ...(Object.keys(sections).length === 0 ? {} : { systemSections: sections }),
    };
    const res = await handle.port.complete(request).then(
      (reply) => ({ ok: true as const, content: reply.content }),
      (err: unknown) => ({ ok: false as const, reason: rejectionReason(err) }),
    );
    await settle(
      res.ok
        ? { member, key, state: 'done', content: res.content }
        : { member, key, state: 'failed', reason: res.reason },
    );
  };

  let next = 0;
  let failure: unknown = null;

  /**
   * Take members off queue until they run out or one throw. A rejected model
   * call is not a throw; it settles that member `failed`. A throw (unreadable
   * context, broken watcher) stop new members taken; those already in flight
   * finish. Error rethrown once last worker done. Fail loud per CONSTRAINTS.md
   * Constraint 3.
   *
   * @returns {Promise<void>} Settle when worker stop.
   */
  const worker = async (): Promise<void> => {
    while (failure === null && next < total) {
      const member = next;
      next += 1;
      try {
        await runMember(member);
      } catch (err: unknown) {
        failure ??= err;
      }
    }
  };

  await Promise.all(Array.from({ length: slots }, () => worker()));

  if (failure !== null) {
    throw failure;
  }

  return {
    released: true,
    findings,
    outcomes: settled.filter((o): o is MemberOutcome => o !== undefined),
  };
}
