import type {
  AuditEvent,
  PresenceEntry,
  RefusalCode,
  ReviewTicket,
  ServerMessage,
} from './protocol';

/**
 * Pure state of the review desk: what the server has confirmed, plus the actions we applied
 * optimistically and are still waiting to hear about (AC-W13, AC-W15). Everything here is a plain
 * function over plain data, so it is tested without a browser or a socket.
 *
 * What the screen shows is `selectTickets`: confirmed tickets with pending actions laid on top.
 * Rolling back is therefore just removing the pending action; nothing has to be "undone".
 */

export type ActionKind = 'edit' | 'approve' | 'reject';

export interface PendingAction {
  requestId: string;
  ticketId: string;
  kind: ActionKind;
  baseVersion: number;
  /** New draft text, for edits. */
  draft?: string;
}

export interface Notice {
  id: number;
  kind: 'info' | 'error';
  text: string;
}

/** A refused edit or decision that needs the reviewer's choice (AC-W14). */
export interface Conflict {
  ticketId: string;
  action: ActionKind;
  /** The reviewer's own text, for edits; undefined for approve/reject. */
  mine?: string;
  /** The server's current ticket. */
  theirs: ReviewTicket;
  /** Who last changed it, when known from the audit stream. */
  by?: string;
}

export type Connection = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface DeskState {
  connection: Connection;
  you: { id: string; name: string } | null;
  confirmed: Record<string, ReviewTicket>;
  order: string[];
  pending: PendingAction[];
  presence: PresenceEntry[];
  audit: AuditEvent[];
  /** Last change seen per ticket, from audit events: who and when. */
  lastChange: Record<string, { reviewer: string; at: string; action: ActionKind }>;
  conflict: Conflict | null;
  notices: Notice[];
  noticeSeq: number;
}

export const AUDIT_KEEP = 200;
const NOTICE_KEEP = 4;

export function initialState(): DeskState {
  return {
    connection: 'connecting',
    you: null,
    confirmed: {},
    order: [],
    pending: [],
    presence: [],
    audit: [],
    lastChange: {},
    conflict: null,
    notices: [],
    noticeSeq: 0,
  };
}

export type DeskEvent =
  | { type: 'connection'; status: Connection }
  | { type: 'server'; message: ServerMessage }
  | { type: 'optimistic'; action: PendingAction }
  | { type: 'timeout'; requestId: string }
  /** The socket went away: whatever was waiting for an answer will never get one. */
  | { type: 'lost' }
  | { type: 'notice'; kind: Notice['kind']; text: string }
  | { type: 'dismissNotice'; id: number }
  | { type: 'clearConflict' };

export function deskReducer(state: DeskState, event: DeskEvent): DeskState {
  switch (event.type) {
    case 'connection':
      return { ...state, connection: event.status };
    case 'optimistic':
      return { ...state, pending: [...state.pending, event.action] };
    case 'notice':
      return addNotice(state, event.kind, event.text);
    case 'dismissNotice':
      return { ...state, notices: state.notices.filter((n) => n.id !== event.id) };
    case 'clearConflict':
      return { ...state, conflict: null };
    case 'timeout':
      return rollback(
        state,
        event.requestId,
        'The server did not answer, so your change was undone.',
      );
    case 'lost': {
      if (state.pending.length === 0) return state;
      return addNotice(
        { ...state, pending: [] },
        'error',
        'The connection dropped before the server confirmed your change, so it was undone.',
      );
    }
    case 'server':
      return applyServer(state, event.message);
  }
}

function addNotice(state: DeskState, kind: Notice['kind'], text: string): DeskState {
  const id = state.noticeSeq + 1;
  return {
    ...state,
    noticeSeq: id,
    notices: [...state.notices, { id, kind, text }].slice(-NOTICE_KEEP),
  };
}

/** Keeps the ticket with the higher version: late or duplicate frames never move a ticket back. */
function putTicket(state: DeskState, ticket: ReviewTicket): DeskState {
  const known = state.confirmed[ticket.id];
  if (known && known.version >= ticket.version) return state;
  return {
    ...state,
    confirmed: { ...state.confirmed, [ticket.id]: ticket },
    order: state.order.includes(ticket.id) ? state.order : [...state.order, ticket.id],
  };
}

function putAudit(state: DeskState, event: AuditEvent): DeskState {
  const lastChange = {
    ...state.lastChange,
    [event.ticketId]: { reviewer: event.reviewer, at: event.at, action: event.action },
  };
  if (state.audit.some((e) => e.id === event.id)) return { ...state, lastChange };
  return { ...state, audit: [event, ...state.audit].slice(0, AUDIT_KEEP), lastChange };
}

function applyServer(state: DeskState, message: ServerMessage): DeskState {
  switch (message.type) {
    case 'snapshot': {
      const confirmed = Object.fromEntries(message.tickets.map((t) => [t.id, t]));
      const lastChange: DeskState['lastChange'] = {};
      // The audit list is newest first: the first event seen per ticket is its latest change.
      for (const e of message.audit) {
        lastChange[e.ticketId] ??= { reviewer: e.reviewer, at: e.at, action: e.action };
      }
      return {
        ...state,
        connection: 'open',
        you: message.you,
        confirmed,
        order: message.tickets.map((t) => t.id),
        pending: [],
        presence: message.presence,
        audit: message.audit,
        lastChange,
        conflict: null,
      };
    }
    case 'presence':
      return { ...state, presence: message.presence };
    case 'ticket':
      return putTicket(state, message.ticket);
    case 'audit':
      return putAudit(state, message.event);
    case 'error':
      return addNotice(state, 'error', message.message);
    case 'ack': {
      const action = state.pending.find((p) => p.requestId === message.requestId);
      if (!action) return state; // already rolled back (timeout) or not ours
      const rest: DeskState = {
        ...state,
        pending: state.pending.filter((p) => p.requestId !== message.requestId),
      };
      if (message.ok) {
        const next = putTicket(rest, message.ticket);
        return message.event ? putAudit(next, message.event) : next;
      }
      return refuse(rest, action, message.code, message.message, message.current);
    }
  }
}

function refuse(
  state: DeskState,
  action: PendingAction,
  code: RefusalCode,
  message: string,
  current: ReviewTicket | undefined,
): DeskState {
  const synced = current ? putTicket(state, current) : state;
  const theirs = current ?? synced.confirmed[action.ticketId];
  if ((code === 'conflict' || code === 'locked') && theirs) {
    return {
      ...synced,
      conflict: {
        ticketId: action.ticketId,
        action: action.kind,
        mine: action.kind === 'edit' ? action.draft : undefined,
        theirs,
        by: synced.lastChange[action.ticketId]?.reviewer,
      },
    };
  }
  return addNotice(synced, 'error', `${message} Your change was undone.`);
}

function rollback(state: DeskState, requestId: string, text: string): DeskState {
  if (!state.pending.some((p) => p.requestId === requestId)) return state;
  return addNotice(
    { ...state, pending: state.pending.filter((p) => p.requestId !== requestId) },
    'error',
    text,
  );
}

export interface DisplayTicket extends ReviewTicket {
  /** An action on this ticket is applied on screen but not yet confirmed by the server. */
  pending: boolean;
}

/** The tickets as shown: confirmed state with pending (optimistic) actions applied in order. */
export function selectTickets(state: DeskState): DisplayTicket[] {
  return state.order.flatMap((id) => {
    const base = state.confirmed[id];
    if (!base) return [];
    let shown: ReviewTicket = base;
    let pending = false;
    for (const action of state.pending) {
      if (action.ticketId !== id) continue;
      pending = true;
      shown =
        action.kind === 'edit'
          ? { ...shown, draft: action.draft ?? shown.draft, version: shown.version + 1 }
          : {
              ...shown,
              status: action.kind === 'approve' ? 'approved' : 'rejected',
              version: shown.version + 1,
            };
    }
    return [{ ...shown, pending }];
  });
}

export function hasPending(state: DeskState, ticketId: string): boolean {
  return state.pending.some((p) => p.ticketId === ticketId);
}
