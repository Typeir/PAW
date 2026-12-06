/**
 * PAW Commit Approvals
 *
 * @fileoverview Records refused commits, the operator's approvals, and their use.
 * The commit run, the TUI, and the console share it. An approval is used up by
 * the commit made with it. When that commit did not happen, such as after another
 * hook stopped it, the same content passes again until the approval ends.
 *
 * @module @paw/core/application/commitApprovals
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import {
  approvalState,
  approveRequest,
  isInForce,
  isSameContent,
  withRequests,
  type ApprovalState,
  type CommitApproval,
  type StagedContent,
} from '../domain/commitApproval.js';
import type { HealthReport } from '../domain/gate.js';
import type { ApprovalFilePort, StagedContentPort } from '../ports/commitApproval.js';

/**
 * Record with its state.
 *
 * @interface ApprovalView
 * @property {ApprovalState} state - Where it stands now.
 */
export interface ApprovalView extends CommitApproval {
  readonly state: ApprovalState;
}

/**
 * What a commit run did to the records.
 *
 * @interface CommitSettlement
 * @property {readonly CommitApproval[]} asked - Requests the operator can approve for this content.
 * @property {readonly CommitApproval[]} used - Approvals that let this commit through.
 */
export interface CommitSettlement {
  readonly asked: readonly CommitApproval[];
  readonly used: readonly CommitApproval[];
}

/**
 * The approvals of one repository.
 *
 * @interface CommitApprovals
 * @property {() => Promise<readonly ApprovalView[]>} list - Every record, newest first.
 * @property {(id: string) => Promise<{ ok: true; approval: CommitApproval } | { ok: false; reason: string }>} approve - Approve an open request. For the operator's own action only.
 * @property {() => Promise<ReadonlySet<string>>} approvedGates - Ids of the gates approved for the staged content.
 * @property {(report: HealthReport) => Promise<CommitSettlement>} settle - Record the refusals of a commit run, or the use of its approvals when it passed.
 */
export interface CommitApprovals {
  list(): Promise<readonly ApprovalView[]>;
  approve(
    id: string,
  ): Promise<
    | { readonly ok: true; readonly approval: CommitApproval }
    | { readonly ok: false; readonly reason: string }
  >;
  approvedGates(): Promise<ReadonlySet<string>>;
  settle(report: HealthReport): Promise<CommitSettlement>;
}

/**
 * Where the approvals live.
 *
 * @interface CommitApprovalDeps
 * @property {ApprovalFilePort} file - Stored records.
 * @property {StagedContentPort} staged - Git's view of the commit.
 * @property {() => Date} now - Clock.
 */
export interface CommitApprovalDeps {
  readonly file: ApprovalFilePort;
  readonly staged: StagedContentPort;
  readonly now: () => Date;
}

/**
 * Whether a record is an approval of a gate for a content.
 *
 * @param {CommitApproval} record - The record.
 * @param {string} gate - Gate id.
 * @param {StagedContent} content - The content.
 * @returns {boolean} True when it is, ended or not.
 */
function isFor(record: CommitApproval, gate: string, content: StagedContent): boolean {
  return record.approvedAt !== undefined && record.gate === gate && isSameContent(record, content);
}

/**
 * Create the approvals of a repository.
 *
 * @param {CommitApprovalDeps} deps - File, git, and clock.
 * @returns {CommitApprovals} The approvals.
 */
export function createCommitApprovals({ file, staged, now }: CommitApprovalDeps): CommitApprovals {
  const isSpent = async (record: CommitApproval): Promise<boolean> =>
    record.usedAt !== undefined && (await staged.wasCommitted(record.tree));
  return {
    async list() {
      return (await file.read())
        .map((record) => ({ ...record, state: approvalState(record, now()) }))
        .reverse();
    },
    async approve(id) {
      const edit = approveRequest(await file.read(), id, now());
      if (!edit.ok) {
        return edit;
      }
      await file.write(edit.records);
      return { ok: true, approval: edit.approval };
    },
    async approvedGates() {
      const live = (await file.read()).filter((record) => isInForce(record, now()));
      const gates = new Set<string>();
      if (live.length === 0) {
        return gates;
      }
      const content = await staged.read();
      for (const record of live) {
        if (isSameContent(record, content) && !(await isSpent(record))) {
          gates.add(record.gate);
        }
      }
      return gates;
    },
    async settle(report) {
      const judged = report.gates.filter((result) => result.approvable);
      if (judged.length === 0) {
        return { asked: [], used: [] };
      }
      const before = await file.read();
      const content = await staged.read();
      const used = judged
        .filter(({ approved }) => approved && report.overall === 'PASS')
        .flatMap(({ gate }) => before.filter((record) => isFor(record, gate, content)).slice(-1));
      const usedAt = now().toISOString();
      const after = withRequests(before, report.gates, content, now()).map((record) =>
        used.includes(record) ? { ...record, usedAt } : record,
      );
      if (JSON.stringify(after) !== JSON.stringify(before)) {
        await file.write(after);
      }
      return {
        asked: after.filter(
          (record) => record.approvedAt === undefined && isSameContent(record, content),
        ),
        used,
      };
    },
  };
}
