import { deskReducer, hasPending, initialState, type DeskEvent, type DeskState } from './store';
import { parseServerMessage } from './protocol';

/** The part of the browser `WebSocket` the client uses; tests pass a fake. */
export interface SocketLike {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

export interface ReviewClientOptions {
  url: string;
  name: string;
  createSocket: (url: string) => SocketLike;
  /** How long to wait for an ack before undoing an optimistic change (default 8 s). */
  ackTimeoutMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  newId?: () => string;
}

/**
 * Talks to the review socket and owns the desk state (AC-W13, AC-W15, AC-W17). The React hook is a
 * thin shell over this class: all the behaviour, including optimistic updates, rollback and
 * reconnecting, can be tested with a fake socket.
 */
export class ReviewClient {
  private state: DeskState = initialState();
  private readonly listeners = new Set<() => void>();
  private socket: SocketLike | null = null;
  private stopped = false;
  private attempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly ackTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private seq = 0;
  /** What we last told the server we are looking at, re-sent after a reconnect. */
  private viewing: { ticketId: string | null; editing: boolean } = {
    ticketId: null,
    editing: false,
  };

  constructor(private readonly options: ReviewClientOptions) {}

  getState = (): DeskState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  connect(): void {
    this.stopped = false;
    this.open();
  }

  close(): void {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    for (const timer of this.ackTimers.values()) clearTimeout(timer);
    this.ackTimers.clear();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      socket.close();
    }
    this.dispatch({ type: 'connection', status: 'closed' });
  }

  /** Saves a new draft. `baseVersion` is the version the text was written against. */
  edit(ticketId: string, draft: string, baseVersion: number): boolean {
    return this.act('edit', ticketId, baseVersion, draft);
  }

  approve(ticketId: string): boolean {
    return this.decide('approve', ticketId);
  }

  reject(ticketId: string): boolean {
    return this.decide('reject', ticketId);
  }

  /** Tell others which ticket we are looking at and whether we are editing it. */
  view(ticketId: string | null, editing = false): void {
    this.viewing = { ticketId, editing };
    if (this.state.connection === 'open') this.send({ type: 'view', ticketId, editing });
  }

  /** "Take their version" drops the reviewer's text; "Keep my text" saves it on top of theirs. */
  resolveConflict(choice: 'theirs' | 'mine'): void {
    const conflict = this.state.conflict;
    if (!conflict) return;
    this.dispatch({ type: 'clearConflict' });
    if (choice === 'mine' && conflict.mine !== undefined) {
      this.edit(conflict.ticketId, conflict.mine, conflict.theirs.version);
    }
  }

  dismissNotice(id: number): void {
    this.dispatch({ type: 'dismissNotice', id });
  }

  private decide(kind: 'approve' | 'reject', ticketId: string): boolean {
    const ticket = this.state.confirmed[ticketId];
    return ticket ? this.act(kind, ticketId, ticket.version) : false;
  }

  private act(
    kind: 'edit' | 'approve' | 'reject',
    ticketId: string,
    baseVersion: number,
    draft?: string,
  ): boolean {
    if (this.state.connection !== 'open') {
      this.dispatch({
        type: 'notice',
        kind: 'error',
        text: 'Not connected. Try again when the connection is back.',
      });
      return false;
    }
    // One unconfirmed action per ticket keeps the optimistic view simple and the audit trail clear.
    if (hasPending(this.state, ticketId)) return false;
    const requestId =
      this.options.newId?.() ?? `r${++this.seq}-${Math.random().toString(36).slice(2, 8)}`;
    this.dispatch({
      type: 'optimistic',
      action: { requestId, ticketId, kind, baseVersion, draft },
    });
    this.send(
      kind === 'edit'
        ? { type: 'edit', requestId, ticketId, baseVersion, draft }
        : { type: kind, requestId, ticketId, baseVersion },
    );
    this.ackTimers.set(
      requestId,
      setTimeout(() => {
        this.ackTimers.delete(requestId);
        this.dispatch({ type: 'timeout', requestId });
      }, this.options.ackTimeoutMs ?? 8000),
    );
    return true;
  }

  private open(): void {
    this.dispatch({
      type: 'connection',
      status: this.attempts === 0 ? 'connecting' : 'reconnecting',
    });
    const socket = this.options.createSocket(this.options.url);
    this.socket = socket;
    socket.onopen = () => {
      this.send({ type: 'join', name: this.options.name });
    };
    socket.onmessage = (event) => {
      const message = parseServerMessage(event.data);
      if (!message) return; // not something we understand; ignore it rather than trust it
      if (message.type === 'ack') this.clearAckTimer(message.requestId);
      this.dispatch({ type: 'server', message });
      if (message.type === 'snapshot') {
        this.attempts = 0;
        if (this.viewing.ticketId) this.send({ type: 'view', ...this.viewing });
      }
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      for (const timer of this.ackTimers.values()) clearTimeout(timer);
      this.ackTimers.clear();
      this.dispatch({ type: 'lost' });
      if (this.stopped) return;
      this.dispatch({ type: 'connection', status: 'reconnecting' });
      const base = this.options.reconnectBaseMs ?? 500;
      const max = this.options.reconnectMaxMs ?? 5000;
      const delay = Math.min(max, base * 2 ** this.attempts);
      this.attempts += 1;
      this.reconnectTimer = setTimeout(() => this.open(), delay);
    };
    socket.onerror = () => {
      // A failed attempt is followed by `close`, which schedules the retry.
    };
  }

  private clearAckTimer(requestId: string): void {
    clearTimeout(this.ackTimers.get(requestId));
    this.ackTimers.delete(requestId);
  }

  private send(message: unknown): void {
    this.socket?.send(JSON.stringify(message));
  }

  private dispatch(event: DeskEvent): void {
    const next = deskReducer(this.state, event);
    if (next === this.state) return;
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }
}

/** `http://host:3001` becomes `ws://host:3001/review/ws`. */
export function reviewSocketUrl(apiUrl: string): string {
  return `${apiUrl.replace(/^http/, 'ws').replace(/\/$/, '')}/review/ws`;
}
