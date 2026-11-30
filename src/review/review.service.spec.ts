import {
  InMemoryAuditRepository,
  InMemoryReviewRepository,
  type ReviewRepository,
} from './review.repository';
import { SEED_TICKETS } from './review.seed';
import { ReviewService } from './review.service';
import type { ReviewTicket } from './review.types';

function setup(repo: ReviewRepository = new InMemoryReviewRepository()) {
  const audit = new InMemoryAuditRepository();
  return { service: new ReviewService(repo, audit), audit, repo };
}
const ID = 'T-1001';

describe('ReviewService', () => {
  it('AC-D1 starts with the four example tickets, pending, version 1', async () => {
    const tickets = await setup().service.listTickets();
    expect(tickets).toHaveLength(4);
    expect(tickets.every((t) => t.status === 'pending' && t.version === 1)).toBe(true);
    expect(tickets.map((t) => t.id)).toEqual(SEED_TICKETS.map((t) => t.id));
  });

  it('AC-D5 an edit at the current version replaces the draft and bumps the version', async () => {
    const { service } = setup();
    const result = await service.edit('Ann', ID, 1, 'New draft');
    expect(result).toMatchObject({ ok: true, ticket: { draft: 'New draft', version: 2 } });
    expect((await service.listTickets()).find((t) => t.id === ID)?.version).toBe(2);
  });

  it('AC-C1 a stale edit is refused with the current ticket, and nothing changes or is audited', async () => {
    const { service, audit } = setup();
    await service.edit('Ann', ID, 1, 'Ann draft');
    const result = await service.edit('Bob', ID, 1, 'Bob draft');
    expect(result).toMatchObject({
      ok: false,
      code: 'conflict',
      current: { draft: 'Ann draft', version: 2 },
    });
    const stored = (await service.listTickets()).find((t) => t.id === ID);
    expect(stored).toMatchObject({ draft: 'Ann draft', version: 2 });
    expect(await audit.list({ limit: 10 })).toHaveLength(1);
  });

  it('AC-C1 approve and reject against an old version are refused too', async () => {
    const { service } = setup();
    await service.edit('Ann', ID, 1, 'Changed');
    expect(await service.decide('Bob', ID, 1, 'approve')).toMatchObject({
      ok: false,
      code: 'conflict',
    });
    expect(await service.decide('Bob', ID, 1, 'reject')).toMatchObject({
      ok: false,
      code: 'conflict',
    });
  });

  it('AC-C2 approve and reject set the status and bump the version', async () => {
    const { service } = setup();
    expect(await service.decide('Ann', 'T-1001', 1, 'approve')).toMatchObject({
      ok: true,
      ticket: { status: 'approved', version: 2 },
    });
    expect(await service.decide('Ann', 'T-1002', 1, 'reject')).toMatchObject({
      ok: true,
      ticket: { status: 'rejected', version: 2 },
    });
  });

  it('AC-C2 a decided ticket is locked for edit, approve and reject', async () => {
    const { service, audit } = setup();
    await service.decide('Ann', ID, 1, 'approve');
    const eventsBefore = (await audit.list({ limit: 10 })).length;
    for (const result of [
      await service.edit('Bob', ID, 2, 'late'),
      await service.decide('Bob', ID, 2, 'reject'),
      await service.decide('Bob', ID, 2, 'approve'),
    ]) {
      expect(result).toMatchObject({ ok: false, code: 'locked' });
    }
    expect((await audit.list({ limit: 10 })).length).toBe(eventsBefore);
  });

  it('AC-C3 an unknown ticket is not_found', async () => {
    expect(await setup().service.edit('Ann', 'nope', 1, 'x')).toMatchObject({
      ok: false,
      code: 'not_found',
    });
  });

  it('AC-C4 two requests at the same version: exactly one wins, even when started together', async () => {
    const { service } = setup();
    const results = await Promise.all([
      service.edit('Ann', ID, 1, 'A'),
      service.edit('Bob', ID, 1, 'B'),
      service.decide('Cy', ID, 1, 'approve'),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.code === 'conflict')).toHaveLength(2);
    expect((await service.listTickets()).find((t) => t.id === ID)?.version).toBe(2);
  });

  it('AC-C5 an edit that leaves the draft unchanged is a no-op: no version, no audit', async () => {
    const { service, audit } = setup();
    const same = SEED_TICKETS[0]?.draft as string;
    const result = await service.edit('Ann', ID, 1, same);
    expect(result).toMatchObject({ ok: true, ticket: { version: 1 } });
    expect(result.ok && result.event).toBeUndefined();
    expect(await audit.list({ limit: 10 })).toHaveLength(0);
  });

  it('AC-C5 an unchanged edit against a stale version is still a conflict', async () => {
    const { service } = setup();
    await service.edit('Ann', ID, 1, 'x');
    expect(await service.edit('Bob', ID, 1, SEED_TICKETS[0]?.draft as string)).toMatchObject({
      ok: false,
      code: 'conflict',
    });
  });

  it('AC-T1 records reviewer, ticket, time and the texts before and after', async () => {
    const { service, audit } = setup();
    await service.edit('Ann', ID, 1, 'Better draft');
    await service.decide('Bob', ID, 2, 'approve');
    const [approve, edit] = await audit.list({ limit: 10 });
    expect(edit).toMatchObject({
      reviewer: 'Ann',
      ticketId: ID,
      subject: SEED_TICKETS[0]?.subject,
      action: 'edit',
      before: SEED_TICKETS[0]?.draft,
      after: 'Better draft',
    });
    expect(new Date(edit?.at ?? '').toString()).not.toBe('Invalid Date');
    expect(approve).toMatchObject({
      reviewer: 'Bob',
      action: 'approve',
      before: 'pending',
      after: 'approved',
    });
    expect(edit?.id).not.toBe(approve?.id);
  });

  it('AC-D2 depends only on the repository interface: a repository that refuses the write is a conflict', async () => {
    const real = new InMemoryReviewRepository();
    const racing: ReviewRepository = {
      list: () => real.list(),
      get: (id) => real.get(id),
      // Simulates another writer getting in between the read and the write.
      save: async (next, expected) => {
        await real.save({ ...(next as ReviewTicket), draft: 'other writer' }, expected);
        return real.save(next, expected);
      },
    };
    const { service, audit } = setup(racing);
    const result = await service.edit('Ann', ID, 1, 'mine');
    expect(result).toMatchObject({
      ok: false,
      code: 'conflict',
      current: { draft: 'other writer', version: 2 },
    });
    expect(await audit.list({ limit: 5 })).toHaveLength(0);
  });
});

describe('InMemoryAuditRepository', () => {
  const event = (n: number, ticketId = 'T-1') => ({
    id: `e${n}`,
    at: '2026-01-01T00:00:00.000Z',
    reviewer: 'r',
    ticketId,
    subject: 's',
    action: 'edit' as const,
    before: 'a',
    after: 'b',
  });

  it('AC-T3 lists newest first, filters by ticket and honours the limit', async () => {
    const repo = new InMemoryAuditRepository();
    for (const [n, t] of [
      [1, 'T-1'],
      [2, 'T-2'],
      [3, 'T-1'],
    ] as const) {
      await repo.append(event(n, t));
    }
    expect((await repo.list({ limit: 10 })).map((e) => e.id)).toEqual(['e3', 'e2', 'e1']);
    expect((await repo.list({ limit: 10, ticketId: 'T-1' })).map((e) => e.id)).toEqual([
      'e3',
      'e1',
    ]);
    expect((await repo.list({ limit: 1 })).map((e) => e.id)).toEqual(['e3']);
  });

  it('AC-T5 keeps only the most recent events up to its capacity', async () => {
    const repo = new InMemoryAuditRepository(3);
    for (let n = 1; n <= 5; n++) await repo.append(event(n));
    expect((await repo.list({ limit: 10 })).map((e) => e.id)).toEqual(['e5', 'e4', 'e3']);
    expect(new InMemoryAuditRepository().list({ limit: 1 })).resolves.toEqual([]);
  });
});
