import { z } from 'zod';
import { CATEGORIES, PRIORITIES, type Category, type Priority } from '../contracts';

export const REVIEW_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** A triaged ticket in the review queue (AC-D1). `version` starts at 1 and grows with every change. */
export interface ReviewTicket {
  id: string;
  subject: string;
  body: string;
  category: Category;
  priority: Priority;
  draft: string;
  status: ReviewStatus;
  version: number;
  updatedAt: string;
}

export const AUDIT_ACTIONS = ['edit', 'approve', 'reject'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** One human decision (AC-T1). For edits before/after are drafts; otherwise they are statuses. */
export interface AuditEvent {
  id: string;
  at: string;
  reviewer: string;
  ticketId: string;
  subject: string;
  action: AuditAction;
  before: string;
  after: string;
}

export const DRAFT_MAX = 5000;
export const NAME_MAX = 40;
/** Largest frame the server reads (AC-X1). */
export const MAX_FRAME_BYTES = 16 * 1024;

// Control characters and invisible direction/zero-width marks, which can fake or hide a name.
// (built from a string so the file holds no invisible characters)
/* eslint-disable no-control-regex */
const INVISIBLE = new RegExp(
  '[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]',
  'g',
);
/* eslint-enable no-control-regex */

export const reviewerNameSchema = z
  .string()
  .max(200)
  .transform((s) => s.replace(INVISIBLE, '').trim())
  .pipe(z.string().min(1).max(NAME_MAX));

const requestId = z.string().min(1).max(64);
const ticketId = z.string().min(1).max(64);
const baseVersion = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

/** Everything a client may send (AC-X1). Unknown keys are dropped; unknown types are rejected. */
export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join'), name: reviewerNameSchema }),
  z.object({
    type: z.literal('view'),
    ticketId: ticketId.nullable(),
    editing: z.boolean().default(false),
  }),
  z.object({
    type: z.literal('edit'),
    requestId,
    ticketId,
    baseVersion,
    draft: z
      .string()
      .max(DRAFT_MAX)
      .refine((d) => d.trim().length > 0),
  }),
  z.object({ type: z.literal('approve'), requestId, ticketId, baseVersion }),
  z.object({ type: z.literal('reject'), requestId, ticketId, baseVersion }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

export interface PresenceEntry {
  id: string;
  name: string;
  ticketId: string | null;
  editing: boolean;
}

export type RefusalCode = 'conflict' | 'locked' | 'not_found';

export type AckMessage =
  | { type: 'ack'; requestId: string; ok: true; ticket: ReviewTicket; event?: AuditEvent }
  | {
      type: 'ack';
      requestId: string;
      ok: false;
      code: RefusalCode;
      message: string;
      current?: ReviewTicket;
    };

export type ServerMessage =
  | {
      type: 'snapshot';
      you: { id: string; name: string };
      tickets: ReviewTicket[];
      presence: PresenceEntry[];
      audit: AuditEvent[];
    }
  | { type: 'presence'; presence: PresenceEntry[] }
  | { type: 'ticket'; ticket: ReviewTicket }
  | { type: 'audit'; event: AuditEvent }
  | AckMessage
  | { type: 'error'; code: 'invalid_message' | 'not_joined'; message: string };

export { CATEGORIES, PRIORITIES };
