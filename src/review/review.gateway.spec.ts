import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace';
import type { NodeSDK } from '@opentelemetry/sdk-node';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import WebSocket from 'ws';
import { ObservabilityModule } from '../observability/observability.module';
import { createTracingSdk } from '../observability/tracing.config';
import { waitForSpans } from '../observability/test-utils';
import { ReviewModule } from './review.module';
import { MAX_FRAME_BYTES, type ServerMessage } from './review.types';
import { createReviewWsAdapter } from './ws-adapter';

type Msg = ServerMessage & Record<string, unknown>;

class Client {
  readonly inbox: Msg[] = [];
  private readonly waiters: (() => void)[] = [];
  closed: Promise<number>;

  constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => {
      this.inbox.push(JSON.parse(data.toString()) as Msg);
      this.waiters.splice(0).forEach((w) => w());
    });
    this.closed = new Promise((resolve) => ws.on('close', (code) => resolve(code)));
  }

  static async connect(url: string): Promise<Client> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    return new Client(ws);
  }

  send(message: unknown): void {
    this.ws.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  /** Waits for the first not yet consumed message matching `pick` (and consumes it). */
  async next<T extends Msg['type']>(
    type: T,
    where: (m: Extract<Msg, { type: T }>) => boolean = () => true,
  ): Promise<Extract<Msg, { type: T }>> {
    const deadline = Date.now() + 3000;
    for (;;) {
      const i = this.inbox.findIndex((m) => m.type === type && where(m as never));
      if (i >= 0) return this.inbox.splice(i, 1)[0] as Extract<Msg, { type: T }>;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${type}`);
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  }

  /** Lets pending frames arrive, then returns what is in the inbox without consuming it. */
  async quiet(ms = 80): Promise<Msg[]> {
    await new Promise((r) => setTimeout(r, ms));
    return this.inbox;
  }

  async join(name: string): Promise<Extract<Msg, { type: 'snapshot' }>> {
    this.send({ type: 'join', name });
    return this.next('snapshot');
  }
}

describe('ReviewGateway (real sockets, in-memory stores)', () => {
  let app: INestApplication;
  let wsUrl: string;
  let httpUrl: string;
  const clients: Client[] = [];
  const exporter = new InMemorySpanExporter();
  let sdk: NodeSDK;

  beforeAll(async () => {
    sdk = createTracingSdk({}, [new SimpleSpanProcessor({ exporter })]);
    sdk.start();
  });
  afterAll(async () => {
    await sdk.shutdown();
  });

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [ObservabilityModule, ReviewModule],
    }).compile();
    app = module.createNestApplication();
    app.useLogger(false);
    app.useWebSocketAdapter(createReviewWsAdapter(app));
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    httpUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/review/ws`;
    exporter.reset();
  });
  afterEach(async () => {
    clients.splice(0).forEach((c) => c.ws.terminate());
    await app.close();
  });

  async function connect(): Promise<Client> {
    const c = await Client.connect(wsUrl);
    clients.push(c);
    return c;
  }

  it('AC-D3 join returns a snapshot with tickets, presence and recent audit', async () => {
    const ann = await connect();
    const snap = await ann.join('  Ann  ');
    expect(snap.you.name).toBe('Ann');
    expect(snap.tickets).toHaveLength(4);
    expect(snap.presence).toEqual([
      { id: snap.you.id, name: 'Ann', ticketId: null, editing: false },
    ]);
    expect(snap.audit).toEqual([]);
  });

  it('AC-D3 anything before join gets not_joined, and the connection stays usable', async () => {
    const ann = await connect();
    ann.send({ type: 'approve', requestId: 'r1', ticketId: 'T-1001', baseVersion: 1 });
    expect(await ann.next('error')).toMatchObject({ code: 'not_joined' });
    ann.send({ type: 'view', ticketId: 'T-1001', editing: false });
    expect(await ann.next('error')).toMatchObject({ code: 'not_joined' });
    expect((await ann.join('Ann')).tickets[0]?.status).toBe('pending');
  });

  it('AC-D4 presence: others see a join, a view change, editing, and a disconnect', async () => {
    const ann = await connect();
    await ann.join('Ann');
    const bob = await connect();
    const bobSnap = await bob.join('Bob');
    expect(bobSnap.presence.map((p) => p.name).sort()).toEqual(['Ann', 'Bob']);
    expect((await ann.next('presence')).presence.map((p) => p.name).sort()).toEqual(['Ann', 'Bob']);

    bob.send({ type: 'view', ticketId: 'T-1002', editing: true });
    const seen = await ann.next('presence', (m) => m.presence.some((p) => p.ticketId === 'T-1002'));
    expect(seen.presence.find((p) => p.name === 'Bob')).toMatchObject({
      ticketId: 'T-1002',
      editing: true,
    });

    bob.send({ type: 'view', ticketId: null, editing: true });
    const cleared = await ann.next('presence', (m) =>
      m.presence.some((p) => p.name === 'Bob' && p.ticketId === null),
    );
    expect(cleared.presence.find((p) => p.name === 'Bob')?.editing).toBe(false);

    bob.ws.close();
    const left = await ann.next('presence', (m) => m.presence.length === 1);
    expect(left.presence[0]?.name).toBe('Ann');
  });

  it('AC-D5 an edit is acked to the sender and broadcast to the other reviewer, with an audit event', async () => {
    const ann = await connect();
    await ann.join('Ann');
    const bob = await connect();
    await bob.join('Bob');
    ann.send({ type: 'edit', requestId: 'r1', ticketId: 'T-1001', baseVersion: 1, draft: 'Hello' });
    const ack = await ann.next('ack');
    expect(ack).toMatchObject({
      requestId: 'r1',
      ok: true,
      ticket: { id: 'T-1001', draft: 'Hello', version: 2 },
      event: { reviewer: 'Ann', action: 'edit', after: 'Hello' },
    });
    expect(await bob.next('ticket')).toMatchObject({ ticket: { draft: 'Hello', version: 2 } });
    expect(await bob.next('audit')).toMatchObject({ event: { reviewer: 'Ann' } });
    // The sender is told once, by the ack, not again by a broadcast.
    expect((await ann.quiet()).filter((m) => m.type === 'ticket' || m.type === 'audit')).toEqual(
      [],
    );
  });

  it('AC-C1 a stale save gets a conflict ack with the current ticket; nothing is broadcast', async () => {
    const ann = await connect();
    await ann.join('Ann');
    const bob = await connect();
    await bob.join('Bob');
    ann.send({ type: 'edit', requestId: 'a', ticketId: 'T-1001', baseVersion: 1, draft: 'Ann' });
    await ann.next('ack');
    await bob.next('ticket');
    bob.inbox.length = 0;
    ann.inbox.length = 0;

    bob.send({ type: 'edit', requestId: 'b', ticketId: 'T-1001', baseVersion: 1, draft: 'Bob' });
    expect(await bob.next('ack')).toMatchObject({
      requestId: 'b',
      ok: false,
      code: 'conflict',
      current: { draft: 'Ann', version: 2 },
    });
    expect(await ann.quiet()).toEqual([]);
    const audit = await request(httpUrl).get('/audit').expect(200);
    expect(audit.body.events).toHaveLength(1);
  });

  it('AC-C2 approve and reject reach everyone at once; later changes are locked', async () => {
    const ann = await connect();
    await ann.join('Ann');
    const bob = await connect();
    await bob.join('Bob');
    ann.send({ type: 'approve', requestId: 'r1', ticketId: 'T-1001', baseVersion: 1 });
    expect(await ann.next('ack')).toMatchObject({ ok: true, ticket: { status: 'approved' } });
    expect(await bob.next('ticket')).toMatchObject({
      ticket: { id: 'T-1001', status: 'approved', version: 2 },
    });
    bob.send({ type: 'reject', requestId: 'r2', ticketId: 'T-1001', baseVersion: 2 });
    expect(await bob.next('ack')).toMatchObject({ ok: false, code: 'locked' });
    bob.send({ type: 'edit', requestId: 'r3', ticketId: 'T-9999', baseVersion: 1, draft: 'x' });
    expect(await bob.next('ack')).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('AC-T1 the audit reviewer is the joined name; a name field in an edit is ignored', async () => {
    const ann = await connect();
    await ann.join('Ann');
    ann.send({
      type: 'edit',
      requestId: 'r',
      ticketId: 'T-1001',
      baseVersion: 1,
      draft: 'x',
      reviewer: 'Mallory',
    });
    expect(await ann.next('ack')).toMatchObject({ event: { reviewer: 'Ann' } });
  });

  it('AC-T3/AC-D1 GET /audit and GET /review/tickets over HTTP', async () => {
    const ann = await connect();
    await ann.join('Ann');
    ann.send({ type: 'edit', requestId: '1', ticketId: 'T-1001', baseVersion: 1, draft: 'one' });
    await ann.next('ack');
    ann.send({ type: 'approve', requestId: '2', ticketId: 'T-1002', baseVersion: 1 });
    await ann.next('ack');

    const tickets = await request(httpUrl).get('/review/tickets').expect(200);
    expect(tickets.body.tickets).toHaveLength(4);
    const all = await request(httpUrl).get('/audit').expect(200);
    expect(all.body.events.map((e: { action: string }) => e.action)).toEqual(['approve', 'edit']);
    const one = await request(httpUrl).get('/audit?ticketId=T-1001&limit=5').expect(200);
    expect(one.body.events).toHaveLength(1);
    for (const bad of ['limit=0', 'limit=501', 'limit=abc', 'limit=1.5']) {
      await request(httpUrl).get(`/audit?${bad}`).expect(400);
    }
  });

  it.each([
    ['not JSON', 'hello'],
    ['a JSON array', '[]'],
    ['an unknown type', JSON.stringify({ type: 'drop_tables' })],
    ['a Nest-style envelope', JSON.stringify({ event: 'join', data: { name: 'Ann' } })],
    ['an empty name', JSON.stringify({ type: 'join', name: '   ' })],
    ['a name that is only invisible characters', JSON.stringify({ type: 'join', name: '​‮' })],
    ['a name over 40 characters', JSON.stringify({ type: 'join', name: 'x'.repeat(41) })],
    ['a non-string name', JSON.stringify({ type: 'join', name: 7 })],
  ])('AC-X1 rejects %s with invalid_message and keeps the connection', async (_label, frame) => {
    const ann = await connect();
    ann.send(frame);
    expect(await ann.next('error')).toMatchObject({ code: 'invalid_message' });
    expect(ann.ws.readyState).toBe(WebSocket.OPEN);
    expect((await ann.join('Ann')).you.name).toBe('Ann');
  });

  it.each([
    ['an empty draft', { draft: '   ' }],
    ['a draft over 5000 characters', { draft: 'a'.repeat(5001) }],
    ['a fractional version', { baseVersion: 1.5 }],
    ['version 0', { baseVersion: 0 }],
    ['a string version', { baseVersion: '1' }],
    ['a missing ticket id', { ticketId: undefined }],
    ['a missing request id', { requestId: undefined }],
  ])('AC-X1 rejects an edit with %s and changes nothing', async (_label, patch) => {
    const ann = await connect();
    await ann.join('Ann');
    ann.send({
      type: 'edit',
      requestId: 'r',
      ticketId: 'T-1001',
      baseVersion: 1,
      draft: 'ok',
      ...patch,
    });
    expect(await ann.next('error')).toMatchObject({ code: 'invalid_message' });
    const { body } = await request(httpUrl).get('/review/tickets');
    expect(body.tickets[0]).toMatchObject({ version: 1 });
  });

  it('AC-X1 accepts a draft of exactly 5000 characters', async () => {
    const ann = await connect();
    await ann.join('Ann');
    ann.send({
      type: 'edit',
      requestId: 'r',
      ticketId: 'T-1001',
      baseVersion: 1,
      draft: 'a'.repeat(5000),
    });
    expect(await ann.next('ack')).toMatchObject({ ok: true });
  });

  it('AC-X1 a frame over 16 KiB closes the connection (code 1009)', async () => {
    const ann = await connect();
    await ann.join('Ann');
    ann.send(JSON.stringify({ type: 'join', name: 'x'.repeat(MAX_FRAME_BYTES) }));
    expect(await ann.closed).toBe(1009);
  });

  it('AC-X2 control and direction characters are stripped from names', async () => {
    const ann = await connect();
    const snap = await ann.join('A\u0000n‮n');
    expect(snap.you.name).toBe('Ann');
  });

  it('AC-O5/O6/O7 spans name the message type and action outcome, and carry no text or names', async () => {
    const ann = await connect();
    await ann.join('SENTINEL-NAME');
    ann.send({
      type: 'edit',
      requestId: 'r1',
      ticketId: 'T-1001',
      baseVersion: 1,
      draft: 'SENTINEL-DRAFT',
    });
    await ann.next('ack');
    ann.send({ type: 'edit', requestId: 'r2', ticketId: 'T-1001', baseVersion: 1, draft: 'again' });
    await ann.next('ack');
    ann.send('SENTINEL-GARBAGE');
    await ann.next('error');

    const spans = await waitForSpans(exporter, 7);
    const messages = spans.filter((s) => s.name === 'review.socket.message');
    expect(
      messages.map((s) => [s.attributes['ws.message_type'], s.attributes['ws.outcome']]),
    ).toEqual(
      expect.arrayContaining([
        ['join', 'ok'],
        ['edit', 'ok'],
        ['edit', 'refused'],
        ['invalid', 'invalid'],
      ]),
    );
    const actions = spans.filter((s) => s.name === 'review.action');
    expect(actions.map((s) => s.attributes['review.outcome']).sort()).toEqual(['conflict', 'ok']);
    expect(actions[0]?.attributes).toMatchObject({
      'review.action': 'edit',
      'review.ticket_id': 'T-1001',
    });
    expect(JSON.stringify(spans.map((s) => s.attributes))).not.toContain('SENTINEL');
  });
});
