/**
 * PAW Commit Approval Ports
 *
 * @fileoverview What the commit approvals need from the repository: the file that
 * holds them, and git's view of the commit at hand.
 *
 * @module @paw/core/ports/commitApproval
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

import type { CommitApproval, StagedContent } from '../domain/commitApproval.js';

/**
 * Stored requests and approvals, oldest first.
 *
 * @interface ApprovalFilePort
 * @property {() => Promise<readonly CommitApproval[]>} read - Every record; empty when there is no file, rejects when it does not read.
 * @property {(records: readonly CommitApproval[]) => Promise<void>} write - Replace the records.
 */
export interface ApprovalFilePort {
  read(): Promise<readonly CommitApproval[]>;
  write(records: readonly CommitApproval[]): Promise<void>;
}

/**
 * Git's view of the commit at hand.
 *
 * @interface StagedContentPort
 * @property {() => Promise<StagedContent>} read - Content the index holds now; rejects when git cannot tell.
 * @property {(tree: string) => Promise<boolean>} wasCommitted - Whether HEAD recently pointed to a commit with this tree; true when git cannot tell.
 */
export interface StagedContentPort {
  read(): Promise<StagedContent>;
  wasCommitted(tree: string): Promise<boolean>;
}
