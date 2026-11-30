import { z } from 'zod';
import type { Category, Priority } from '@/lib/api';

export const STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ReviewStatus = (typeof STATUSES)[number];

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

export interface AuditEvent {
  id: string;
  at: string;
  reviewer: string;
  ticketId: string;
  subject: string;
  action: 'edit' | 'approve' | 'reject';
  before: string;
  after: string;
}

export interface PresenceEntry {
  id: string;
  name: string;
  ticketId: string | null;
  editing: boolean;
}

export const NAME_MAX = 40;
export const DRAFT_MAX = 5000;

const ticketSchema = z.object({
  id: z.string(),
  subject: z.string(),
  body: z.string(),
  category: z.enum(['billing', 'bug', 'feature_request', 'account', 'other']),
  priority: z.enum(['low', 'medium', 'high']),
  draft: z.string(),
  status: z.enum(STATUSES),
  version: z.number().int(),
  updatedAt: z.string(),
});

const auditSchema = z.object({
  id: z.string(),
  at: z.string(),
  reviewer: z.string(),
  ticketId: z.string(),
  subject: z.string(),
  action: z.enum(['edit', 'approve', 'reject']),
  before: z.string(),
  after: z.string(),
});

const presenceSchema = z.object({
  id: z.string(),
  name: z.string(),
  ticketId: z.string().nullable(),
  editing: z.boolean(),
});

export const REFUSAL_CODES = ['conflict', 'locked', 'not_found'] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];

/** Everything the server may send. The client validates every frame before using it. */
export const serverMessageSchema = z.union([
  z.object({
    type: z.literal('snapshot'),
    you: z.object({ id: z.string(), name: z.string() }),
    tickets: z.array(ticketSchema),
    presence: z.array(presenceSchema),
    audit: z.array(auditSchema),
  }),
  z.object({ type: z.literal('presence'), presence: z.array(presenceSchema) }),
  z.object({ type: z.literal('ticket'), ticket: ticketSchema }),
  z.object({ type: z.literal('audit'), event: auditSchema }),
  z.object({
    type: z.literal('ack'),
    requestId: z.string(),
    ok: z.literal(true),
    ticket: ticketSchema,
    event: auditSchema.optional(),
  }),
  z.object({
    type: z.literal('ack'),
    requestId: z.string(),
    ok: z.literal(false),
    code: z.enum(REFUSAL_CODES),
    message: z.string(),
    current: ticketSchema.optional(),
  }),
  z.object({
    type: z.literal('error'),
    code: z.enum(['invalid_message', 'not_joined']),
    message: z.string(),
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

export function parseServerMessage(data: unknown): ServerMessage | undefined {
  if (typeof data !== 'string') return undefined;
  try {
    const parsed = serverMessageSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
