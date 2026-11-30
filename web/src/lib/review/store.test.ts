import { describe, expect, it } from 'vitest';
import { AUDIT, TICKETS, ticket } from './fixtures';
import type { ServerMessage } from './protocol';
import { deskReducer, initialState, selectTickets, type DeskEvent, type DeskState } from './store';

function run(events: DeskEvent[], from: DeskState = initialState()): DeskState {
  return events.reduce(deskReducer, from);
}
const server = (message: ServerMessage): DeskEvent => ({ type: 'server', message });
const snapshot = (tickets = TICKETS, audit = AUDIT): DeskEvent =>
  server({ type: 'snapshot', you: { id: 'me', name: 'Ann' }, tickets, presence: [], audit });
const edit = (requestId: string, ticketId: string, draft: string, baseVersion = 1): DeskEvent => ({
  type: 'optimistic',
  action: { requestId, ticketId, kind: 'edit', baseVersion, draft },
});
const decision = (
  requestId: string,
  ticketId: string,
  kind: 'approve' | 'reject',
  v = 1,
): DeskEvent => ({
  type: 'optimistic',
  action: { requestId, ticketId, kind, baseVersion: v },
});
const shown = (s: DeskState, id: string) => selectTickets(s).find((t) => t.id === id);

describe('desk store (AC-W13, AC-W15)', () => {
  it('a snapshot replaces everything and marks the desk open', () => {
    const s = run([snapshot()]);
    expect(s.connection).toBe('open');
    expect(s.you?.name).toBe('Ann');
    expect(selectTickets(s).map((t) => t.id)).toEqual(TICKETS.map((t) => t.id));
    expect(s.lastChange['T-1001']).toMatchObject({ reviewer: 'Ada', action: 'edit' });
  });

  it('an optimistic edit shows at once, marked pending, with the next version', () => {
    const s = run([snapshot(), edit('r1', 'T-1001', 'New text')]);
    expect(shown(s, 'T-1001')).toMatchObject({ draft: 'New text', version: 2, pending: true });
    expect(s.confirmed['T-1001']?.draft).toBe(TICKETS[0]?.draft); // the confirmed copy is untouched
  });

  it('an optimistic approve and reject show the new status at once', () => {
    const s = run([
      snapshot(),
      decision('r1', 'T-1001', 'approve'),
      decision('r2', 'T-1002', 'reject'),
    ]);
    expect(shown(s, 'T-1001')).toMatchObject({ status: 'approved', pending: true });
    expect(shown(s, 'T-1002')).toMatchObject({ status: 'rejected', pending: true });
  });

  it('an ok ack confirms: the server ticket replaces the guess and pending clears', () => {
    const saved = ticket({ draft: 'New text', version: 2 });
    const s = run([
      snapshot(),
      edit('r1', 'T-1001', 'New text'),
      server({ type: 'ack', requestId: 'r1', ok: true, ticket: saved, event: AUDIT[1] }),
    ]);
    expect(shown(s, 'T-1001')).toMatchObject({ draft: 'New text', version: 2, pending: false });
    expect(s.pending).toEqual([]);
  });

  it('a refused ack rolls back to the previous state and explains why (not_found)', () => {
    const s = run([
      snapshot(),
      edit('r1', 'T-1001', 'New text'),
      server({
        type: 'ack',
        requestId: 'r1',
        ok: false,
        code: 'not_found',
        message: 'That ticket does not exist.',
      }),
    ]);
    expect(shown(s, 'T-1001')).toMatchObject({
      draft: TICKETS[0]?.draft,
      version: 1,
      pending: false,
    });
    expect(s.notices.at(-1)?.text).toContain('That ticket does not exist.');
    expect(s.notices.at(-1)?.text).toContain('undone');
    expect(s.conflict).toBeNull();
  });

  it('a conflict rolls back, takes the server version, and opens the conflict with my text and who changed it', () => {
    const theirs = ticket({ draft: 'Ada was here', version: 2 });
    const s = run([
      snapshot(),
      edit('r1', 'T-1001', 'My text'),
      server({
        type: 'ack',
        requestId: 'r1',
        ok: false,
        code: 'conflict',
        message: 'x',
        current: theirs,
      }),
    ]);
    expect(shown(s, 'T-1001')).toMatchObject({ draft: 'Ada was here', version: 2, pending: false });
    expect(s.conflict).toMatchObject({
      ticketId: 'T-1001',
      action: 'edit',
      mine: 'My text',
      by: 'Ada',
    });
    expect(s.conflict?.theirs.version).toBe(2);
  });

  it('a conflict on approve opens the conflict without text of mine', () => {
    const theirs = ticket({ draft: 'Edited', version: 2 });
    const s = run([
      snapshot(),
      decision('r1', 'T-1001', 'approve'),
      server({
        type: 'ack',
        requestId: 'r1',
        ok: false,
        code: 'conflict',
        message: 'x',
        current: theirs,
      }),
    ]);
    expect(s.conflict).toMatchObject({ action: 'approve', mine: undefined });
    expect(shown(s, 'T-1001')?.status).toBe('pending');
  });

  it('a timeout rolls back and says the server did not answer; a late ack is then ignored', () => {
    const late = ticket({ draft: 'New text', version: 2 });
    const s = run([
      snapshot(),
      edit('r1', 'T-1001', 'New text'),
      { type: 'timeout', requestId: 'r1' },
      server({ type: 'ack', requestId: 'r1', ok: true, ticket: late }),
    ]);
    expect(shown(s, 'T-1001')).toMatchObject({ draft: TICKETS[0]?.draft, pending: false });
    expect(s.notices[0]?.text).toContain('did not answer');
  });

  it('a remote update arriving while my action is pending is kept underneath, not lost', () => {
    const remote = ticket({ draft: 'Remote', version: 2 });
    const s = run([
      snapshot(),
      edit('r1', 'T-1002', 'Mine', 1),
      server({ type: 'ticket', ticket: remote }),
    ]);
    // different ticket: both visible
    expect(shown(s, 'T-1001')).toMatchObject({ draft: 'Remote', pending: false });
    expect(shown(s, 'T-1002')).toMatchObject({ draft: 'Mine', pending: true });
  });

  it('a remote update to the same ticket shows under my pending edit, and a refusal then reveals it', () => {
    const remote = ticket({ draft: 'Remote', version: 2 });
    const s1 = run([
      snapshot(),
      edit('r1', 'T-1001', 'Mine'),
      server({ type: 'ticket', ticket: remote }),
    ]);
    expect(shown(s1, 'T-1001')).toMatchObject({ draft: 'Mine', version: 3, pending: true });
    const s2 = run(
      [
        server({
          type: 'ack',
          requestId: 'r1',
          ok: false,
          code: 'conflict',
          message: 'x',
          current: remote,
        }),
      ],
      s1,
    );
    expect(shown(s2, 'T-1001')).toMatchObject({ draft: 'Remote', version: 2, pending: false });
  });

  it('never moves a ticket back to an older version', () => {
    const s = run([
      snapshot(),
      server({ type: 'ticket', ticket: ticket({ version: 5, draft: 'new' }) }),
      server({ type: 'ticket', ticket: ticket({ version: 4, draft: 'old' }) }),
    ]);
    expect(shown(s, 'T-1001')).toMatchObject({ draft: 'new', version: 5 });
  });

  it('audit events are added newest first, once, and update lastChange', () => {
    const extra = { ...AUDIT[0]!, id: 'e9', reviewer: 'Zed', ticketId: 'T-1002' };
    const s = run([
      snapshot(),
      server({ type: 'audit', event: extra }),
      server({ type: 'audit', event: extra }),
    ]);
    expect(s.audit.map((e) => e.id)).toEqual(['e9', 'e3', 'e2', 'e1']);
    expect(s.lastChange['T-1002']?.reviewer).toBe('Zed');
  });

  it('losing the connection undoes pending actions with an explanation; a new snapshot resets state', () => {
    const s1 = run([snapshot(), edit('r1', 'T-1001', 'Mine'), { type: 'lost' }]);
    expect(s1.pending).toEqual([]);
    expect(shown(s1, 'T-1001')?.draft).toBe(TICKETS[0]?.draft);
    expect(s1.notices.at(-1)?.text).toContain('connection dropped');
    const s2 = run(
      [
        { type: 'connection', status: 'reconnecting' },
        snapshot([ticket({ draft: 'After reconnect', version: 7 })], []),
      ],
      s1,
    );
    expect(s2.connection).toBe('open');
    expect(selectTickets(s2)).toHaveLength(1);
    expect(shown(s2, 'T-1001')).toMatchObject({ draft: 'After reconnect', version: 7 });
  });

  it('keeps at most four notices and can dismiss one', () => {
    const s = run(
      Array.from({ length: 6 }, (_, i): DeskEvent => ({
        type: 'notice',
        kind: 'info',
        text: `n${i}`,
      })),
    );
    expect(s.notices.map((n) => n.text)).toEqual(['n2', 'n3', 'n4', 'n5']);
    expect(run([{ type: 'dismissNotice', id: s.notices[0]!.id }], s).notices).toHaveLength(3);
  });

  it('an error message from the server becomes a notice', () => {
    const s = run([server({ type: 'error', code: 'invalid_message', message: 'Bad frame.' })]);
    expect(s.notices[0]).toMatchObject({ kind: 'error', text: 'Bad frame.' });
  });
});
