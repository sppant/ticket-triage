import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  AUDIT_REPOSITORY,
  REVIEW_REPOSITORY,
  type AuditQuery,
  type AuditRepository,
  type ReviewRepository,
} from './review.repository';
import type { AuditAction, AuditEvent, RefusalCode, ReviewTicket } from './review.types';

export type ReviewResult =
  | { ok: true; ticket: ReviewTicket; event?: AuditEvent }
  | { ok: false; code: RefusalCode; message: string; current?: ReviewTicket };

/** Why the request was refused or ignored, for spans (AC-O6). */
export type ReviewOutcome = 'ok' | 'unchanged' | RefusalCode;

export function outcomeOf(result: ReviewResult): ReviewOutcome {
  if (!result.ok) return result.code;
  return result.event ? 'ok' : 'unchanged';
}

/**
 * The rules of the review queue: optimistic concurrency on `version` (AC-C1), final decisions
 * (AC-C2), and one audit event per change (AC-T1, AC-T2).
 */
@Injectable()
export class ReviewService {
  constructor(
    @Inject(REVIEW_REPOSITORY) private readonly tickets: ReviewRepository,
    @Inject(AUDIT_REPOSITORY) private readonly audit: AuditRepository,
  ) {}

  listTickets(): Promise<ReviewTicket[]> {
    return this.tickets.list();
  }

  listAudit(query: AuditQuery): Promise<AuditEvent[]> {
    return this.audit.list(query);
  }

  edit(
    reviewer: string,
    ticketId: string,
    baseVersion: number,
    draft: string,
  ): Promise<ReviewResult> {
    return this.change(reviewer, ticketId, baseVersion, 'edit', (t) => ({
      next: { ...t, draft },
      before: t.draft,
      after: draft,
      unchanged: t.draft === draft,
    }));
  }

  decide(
    reviewer: string,
    ticketId: string,
    baseVersion: number,
    action: 'approve' | 'reject',
  ): Promise<ReviewResult> {
    const status = action === 'approve' ? 'approved' : 'rejected';
    return this.change(reviewer, ticketId, baseVersion, action, (t) => ({
      next: { ...t, status },
      before: t.status,
      after: status,
      unchanged: false,
    }));
  }

  private async change(
    reviewer: string,
    ticketId: string,
    baseVersion: number,
    action: AuditAction,
    apply: (t: ReviewTicket) => {
      next: ReviewTicket;
      before: string;
      after: string;
      unchanged: boolean;
    },
  ): Promise<ReviewResult> {
    const current = await this.tickets.get(ticketId);
    if (!current) return { ok: false, code: 'not_found', message: 'That ticket does not exist.' };
    if (current.version !== baseVersion) return conflict(current);
    if (current.status !== 'pending') {
      return {
        ok: false,
        code: 'locked',
        message: `This ticket is already ${current.status}; decisions are final.`,
        current,
      };
    }
    const { next, before, after, unchanged } = apply(current);
    if (unchanged) return { ok: true, ticket: current };
    const saved: ReviewTicket = {
      ...next,
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
    };
    // Compare-and-set: if another request got in first the repository refuses and we report it.
    if (!(await this.tickets.save(saved, current.version))) {
      const latest = await this.tickets.get(ticketId);
      return latest ? conflict(latest) : { ok: false, code: 'not_found', message: 'Gone.' };
    }
    const event: AuditEvent = {
      id: randomUUID(),
      at: saved.updatedAt,
      reviewer,
      ticketId,
      subject: saved.subject,
      action,
      before,
      after,
    };
    await this.audit.append(event);
    return { ok: true, ticket: saved, event };
  }
}

function conflict(current: ReviewTicket): ReviewResult {
  return {
    ok: false,
    code: 'conflict',
    message: 'Someone else changed this ticket since you opened it.',
    current,
  };
}
