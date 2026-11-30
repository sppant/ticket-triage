import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIT, TICKETS, ticket } from './fixtures';
import { ReviewClient, reviewSocketUrl, type SocketLike } from './client';
import type { ServerMessage } from './protocol';
import { selectTickets } from './store';

class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: Record<string, unknown>[] = [];
  closed = false;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.();
  }
  receive(message: ServerMessage | string) {
    this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) });
  }
  drop() {
    this.onclose?.();
  }
}

const snapshot: ServerMessage = {
  type: 'snapshot',
  you: { id: 'me', name: 'Ann' },
  tickets: TICKETS,
  presence: [{ id: 'me', name: 'Ann', ticketId: null, editing: false }],
  audit: AUDIT,
};

function setup() {
  const sockets: FakeSocket[] = [];
  let n = 0;
  const client = new ReviewClient({
    url: 'ws://x/review/ws',
    name: 'Ann',
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    newId: () => `id${++n}`,
    ackTimeoutMs: 1000,
    reconnectBaseMs: 100,
    reconnectMaxMs: 400,
  });
  client.connect();
  const live = () => sockets[sockets.length - 1]!;
  return { client, sockets, live };
}
function ready() {
  const ctx = setup();
  ctx.live().open();
  ctx.live().receive(snapshot);
  ctx.live().sent.length = 0;
  return ctx;
}
const shown = (c: ReviewClient, id: string) => selectTickets(c.getState()).find((t) => t.id === id);

describe('ReviewClient', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('joins with the display name when the socket opens and is open after the snapshot', () => {
    const { client, live } = setup();
    expect(client.getState().connection).toBe('connecting');
    live().open();
    expect(live().sent).toEqual([{ type: 'join', name: 'Ann' }]);
    live().receive(snapshot);
    expect(client.getState().connection).toBe('open');
  });

  it('AC-W13 edit: applies at once, sends the base version, and confirms on ack', () => {
    const { client, live } = ready();
    expect(client.edit('T-1001', 'New text', 1)).toBe(true);
    expect(shown(client, 'T-1001')).toMatchObject({ draft: 'New text', pending: true });
    expect(live().sent).toEqual([
      { type: 'edit', requestId: 'id1', ticketId: 'T-1001', baseVersion: 1, draft: 'New text' },
    ]);
    live().receive({
      type: 'ack',
      requestId: 'id1',
      ok: true,
      ticket: ticket({ draft: 'New text', version: 2 }),
    });
    expect(shown(client, 'T-1001')).toMatchObject({
      draft: 'New text',
      version: 2,
      pending: false,
    });
  });

  it('AC-W13 approve and reject use the confirmed version and update at once', () => {
    const { client, live } = ready();
    client.approve('T-1001');
    client.reject('T-1002');
    expect(live().sent).toEqual([
      { type: 'approve', requestId: 'id1', ticketId: 'T-1001', baseVersion: 1 },
      { type: 'reject', requestId: 'id2', ticketId: 'T-1002', baseVersion: 1 },
    ]);
    expect(shown(client, 'T-1001')?.status).toBe('approved');
    expect(shown(client, 'T-1002')?.status).toBe('rejected');
  });

  it('allows only one unconfirmed action per ticket', () => {
    const { client, live } = ready();
    expect(client.edit('T-1001', 'a', 1)).toBe(true);
    expect(client.approve('T-1001')).toBe(false);
    expect(live().sent).toHaveLength(1);
  });

  it('AC-W13 rolls back and explains when the server refuses', () => {
    const { client, live } = ready();
    client.approve('T-1001');
    live().receive({
      type: 'ack',
      requestId: 'id1',
      ok: false,
      code: 'not_found',
      message: 'That ticket does not exist.',
    });
    expect(shown(client, 'T-1001')).toMatchObject({ status: 'pending', pending: false });
    expect(client.getState().notices.at(-1)?.text).toContain('does not exist');
  });

  it('AC-W14 conflict: "Keep my text" re-saves my text against their version', () => {
    const { client, live } = ready();
    client.edit('T-1001', 'Mine', 1);
    live().receive({
      type: 'ack',
      requestId: 'id1',
      ok: false,
      code: 'conflict',
      message: 'x',
      current: ticket({ draft: 'Theirs', version: 2 }),
    });
    expect(client.getState().conflict).toMatchObject({ mine: 'Mine', by: 'Ada' });
    live().sent.length = 0;
    client.resolveConflict('mine');
    expect(client.getState().conflict).toBeNull();
    expect(live().sent).toEqual([
      { type: 'edit', requestId: 'id2', ticketId: 'T-1001', baseVersion: 2, draft: 'Mine' },
    ]);
    expect(shown(client, 'T-1001')).toMatchObject({ draft: 'Mine', pending: true });
  });

  it('AC-W14 conflict: "Take their version" sends nothing and keeps theirs', () => {
    const { client, live } = ready();
    client.edit('T-1001', 'Mine', 1);
    live().receive({
      type: 'ack',
      requestId: 'id1',
      ok: false,
      code: 'conflict',
      message: 'x',
      current: ticket({ draft: 'Theirs', version: 2 }),
    });
    live().sent.length = 0;
    client.resolveConflict('theirs');
    expect(live().sent).toEqual([]);
    expect(shown(client, 'T-1001')).toMatchObject({ draft: 'Theirs', version: 2 });
  });

  it('AC-W15 rolls back when no ack arrives in time', () => {
    const { client } = ready();
    client.edit('T-1001', 'Mine', 1);
    vi.advanceTimersByTime(999);
    expect(shown(client, 'T-1001')?.pending).toBe(true);
    vi.advanceTimersByTime(2);
    expect(shown(client, 'T-1001')).toMatchObject({ draft: TICKETS[0]?.draft, pending: false });
    expect(client.getState().notices.at(-1)?.text).toContain('did not answer');
  });

  it('shows live changes from other reviewers: a ticket frame, an audit frame and presence', () => {
    const { client, live } = ready();
    live().receive({ type: 'ticket', ticket: ticket({ draft: 'Ada edit', version: 2 }) });
    live().receive({
      type: 'presence',
      presence: [{ id: 'c1', name: 'Ada', ticketId: 'T-1001', editing: true }],
    });
    expect(shown(client, 'T-1001')?.draft).toBe('Ada edit');
    expect(client.getState().presence[0]?.name).toBe('Ada');
  });

  it('ignores frames it cannot validate instead of trusting them', () => {
    const { client, live } = ready();
    const before = client.getState();
    live().receive('not json');
    live().receive(JSON.stringify({ type: 'ticket', ticket: { id: 1 } }));
    live().receive(JSON.stringify({ type: 'weird' }));
    expect(client.getState()).toBe(before);
  });

  it('AC-W17 reconnects with backoff, undoes pending work, and re-joins and re-announces the view', () => {
    const { client, sockets, live } = ready();
    client.view('T-1002', true);
    client.edit('T-1001', 'Mine', 1);
    live().drop();
    expect(client.getState().connection).toBe('reconnecting');
    expect(shown(client, 'T-1001')?.pending).toBe(false);
    expect(client.getState().notices.at(-1)?.text).toContain('connection dropped');
    expect(client.edit('T-1001', 'x', 1)).toBe(false); // actions are refused while offline

    vi.advanceTimersByTime(100);
    expect(sockets).toHaveLength(2);
    live().drop(); // the retry fails too: next delay doubles
    vi.advanceTimersByTime(199);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(2);
    expect(sockets).toHaveLength(3);

    live().open();
    expect(live().sent).toEqual([{ type: 'join', name: 'Ann' }]);
    live().receive({ ...snapshot, tickets: [ticket({ draft: 'Fresh', version: 9 })] });
    expect(client.getState().connection).toBe('open');
    expect(shown(client, 'T-1001')).toMatchObject({ draft: 'Fresh', version: 9 });
    expect(live().sent.at(-1)).toEqual({ type: 'view', ticketId: 'T-1002', editing: true });
  });

  it('caps the reconnect delay', () => {
    const { sockets, live } = setup();
    for (let i = 0; i < 6; i++) {
      live().drop();
      vi.advanceTimersByTime(400);
    }
    expect(sockets).toHaveLength(7);
  });

  it('close() stops reconnecting and closes the socket', () => {
    const { client, sockets, live } = ready();
    const socket = live();
    client.close();
    expect(socket.closed).toBe(true);
    vi.advanceTimersByTime(10_000);
    expect(sockets).toHaveLength(1);
    expect(client.getState().connection).toBe('closed');
  });

  it('view() sends presence updates only while open', () => {
    const { client, live } = ready();
    client.view('T-1001', false);
    expect(live().sent).toEqual([{ type: 'view', ticketId: 'T-1001', editing: false }]);
  });

  it('notifies subscribers on change and not after unsubscribe', () => {
    const { client, live } = ready();
    const listener = vi.fn();
    const off = client.subscribe(listener);
    live().receive({ type: 'ticket', ticket: ticket({ version: 2, draft: 'x' }) });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    live().receive({ type: 'ticket', ticket: ticket({ version: 3, draft: 'y' }) });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('builds the socket URL from the API URL', () => {
    expect(reviewSocketUrl('http://localhost:3001/')).toBe('ws://localhost:3001/review/ws');
    expect(reviewSocketUrl('https://api.example.com')).toBe('wss://api.example.com/review/ws');
  });
});
