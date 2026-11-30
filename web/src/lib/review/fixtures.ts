import type { AuditEvent, PresenceEntry, ReviewTicket } from './protocol';

/** Small synthetic data shared by unit tests and Storybook stories. */
export function ticket(over: Partial<ReviewTicket> = {}): ReviewTicket {
  return {
    id: 'T-1001',
    subject: 'Charged twice for my March subscription',
    body: 'Hi, I noticed two identical charges of $49.00 on my card. Could you refund the duplicate?',
    category: 'billing',
    priority: 'high',
    draft:
      'Thanks for flagging this. We are checking your March invoice and will refund the duplicate.',
    status: 'pending',
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

export const TICKETS: ReviewTicket[] = [
  ticket(),
  ticket({
    id: 'T-1002',
    subject: 'App crashes when exporting a report to PDF',
    category: 'bug',
    priority: 'medium',
    draft: 'Thanks for the detailed report. We have passed it to engineering.',
  }),
  ticket({
    id: 'T-1003',
    subject: 'Cannot sign in, please call me',
    category: 'account',
    status: 'approved',
    version: 3,
    draft: 'Sorry you are locked out. We have sent a reset link.',
  }),
  ticket({
    id: 'T-1004',
    subject: 'Would love a dark mode',
    category: 'feature_request',
    priority: 'low',
    status: 'rejected',
    version: 2,
    draft: 'Thanks for the suggestion.',
  }),
];

export const PRESENCE: PresenceEntry[] = [
  { id: 'c1', name: 'Ada', ticketId: 'T-1001', editing: true },
  { id: 'c2', name: 'Grace', ticketId: 'T-1001', editing: false },
  { id: 'c3', name: 'Linus', ticketId: 'T-1002', editing: false },
  { id: 'c4', name: 'Margaret', ticketId: null, editing: false },
];

export const AUDIT: AuditEvent[] = [
  {
    id: 'e3',
    at: '2026-01-01T10:05:00.000Z',
    reviewer: 'Grace',
    ticketId: 'T-1003',
    subject: 'Cannot sign in, please call me',
    action: 'approve',
    before: 'pending',
    after: 'approved',
  },
  {
    id: 'e2',
    at: '2026-01-01T10:03:00.000Z',
    reviewer: 'Ada',
    ticketId: 'T-1001',
    subject: 'Charged twice for my March subscription',
    action: 'edit',
    before: 'Thanks for flagging this.',
    after: 'Thanks for flagging this, and sorry about the double charge.',
  },
  {
    id: 'e1',
    at: '2026-01-01T10:01:00.000Z',
    reviewer: 'Linus',
    ticketId: 'T-1004',
    subject: 'Would love a dark mode',
    action: 'reject',
    before: 'pending',
    after: 'rejected',
  },
];
