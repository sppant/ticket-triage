import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../src/app.module';
import { createReviewWsAdapter } from '../src/review/ws-adapter';
import type { ModelProvider } from '../src/contracts';
import { FAKE_PROVIDER, HOSTED_PROVIDER, LOCAL_PROVIDER } from '../src/triage/triage.module';

interface Sse {
  event: string;
  data: Record<string, unknown>;
}

function parseSse(text: string): Sse[] {
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const event = /^event: (.+)$/m.exec(block)?.[1] ?? '';
      const data = JSON.parse(/^data: (.+)$/m.exec(block)?.[1] ?? '{}') as Record<string, unknown>;
      return { event, data };
    });
}

async function start(
  overrides: Partial<Record<symbol, unknown>> = {},
): Promise<{ app: INestApplication; url: string }> {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  for (const token of Object.getOwnPropertySymbols(overrides)) {
    builder = builder.overrideProvider(token).useValue(overrides[token]);
  }
  const app = (await builder.compile()).createNestApplication();
  app.useWebSocketAdapter(createReviewWsAdapter(app));
  app.useLogger(false);
  await app.listen(0);
  const { port } = app.getHttpServer().address() as AddressInfo;
  return { app, url: `http://127.0.0.1:${port}` };
}

const ticket = { subject: 'Double charge', body: 'I was charged twice, please refund. Urgent.' };
const post = (url: string, body: unknown, signal?: AbortSignal): Promise<Response> =>
  fetch(`${url}/triage/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

describe('POST /triage/stream (e2e, fake provider)', () => {
  let app: INestApplication;
  let url: string;
  const prev = process.env.TRIAGE_PROVIDER;

  beforeAll(async () => {
    process.env.TRIAGE_PROVIDER = 'fake';
    ({ app, url } = await start());
  });
  afterAll(async () => {
    await app.close();
    if (prev === undefined) delete process.env.TRIAGE_PROVIDER;
    else process.env.TRIAGE_PROVIDER = prev;
  });

  it('AC-S1 streams meta, then tokens, then done as text/event-stream', async () => {
    const res = await post(url, ticket);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const events = parseSse(await res.text());
    const names = events.map((e) => e.event);
    expect(names[0]).toBe('meta');
    expect(names.at(-1)).toBe('done');
    expect(names.slice(1, -1).every((n) => n === 'token')).toBe(true);
    expect(names.filter((n) => n === 'token').length).toBeGreaterThan(5);
    expect(events[0]?.data).toMatchObject({
      provider: 'fake',
      model: 'fake-1',
      route_reason: 'fake provider: TRIAGE_PROVIDER=fake',
      retrieval: 'keyword',
    });
    expect(events[0]?.data.sources).toEqual(
      expect.arrayContaining(['Duplicate charges and failed payments']),
    );
    const tokens = events.filter((e) => e.event === 'token').map((e) => e.data.text as string);
    const done = events.at(-1)?.data as {
      text: string;
      latency_ms: number;
      first_token_ms: number;
    };
    expect(tokens.join('')).toBe(done.text);
    expect(done.latency_ms).toBeGreaterThanOrEqual(0);
    expect(done.first_token_ms).toBeGreaterThanOrEqual(0);
  });

  it('AC-S2 gives the same tokens for the same ticket', async () => {
    const a = parseSse(await (await post(url, ticket)).text()).filter((e) => e.event === 'token');
    const b = parseSse(await (await post(url, ticket)).text()).filter((e) => e.event === 'token');
    expect(a).toEqual(b);
  });

  it.each([
    ['missing body', { subject: 'x' }],
    ['empty subject', { subject: '', body: 'x' }],
    ['body too long', { subject: 'x', body: 'a'.repeat(5001) }],
  ])('AC-S1 returns 400 JSON, not a stream, for %s', async (_n, payload) => {
    const res = await post(url, payload);
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('application/json');
  });

  it('AC-S7 leaves POST /triage unchanged', async () => {
    const res = await fetch(`${url}/triage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(ticket),
    });
    expect(res.status).toBe(200);
    expect(Object.keys((await res.json()) as object)).toContain('draft_reply');
  });
});

describe('POST /triage/stream failure and routing paths (e2e)', () => {
  it('AC-S4 ends with one error event and no done when the provider fails midway', async () => {
    const provider: ModelProvider = {
      id: 'fake',
      model: 'bad',
      complete: jest.fn(),
      async *stream() {
        yield 'Hello ';
        throw new Error('SENTINEL-BODY exploded');
      },
    };
    const { app, url } = await start({ [FAKE_PROVIDER]: provider });
    const prev = process.env.TRIAGE_PROVIDER;
    try {
      const text = await (await post(url, { subject: 's', body: 'SENTINEL-BODY' })).text();
      const events = parseSse(text);
      expect(events.map((e) => e.event)).toEqual(['meta', 'token', 'error']);
      expect(text).not.toContain('SENTINEL');
    } finally {
      await app.close();
      if (prev === undefined) delete process.env.TRIAGE_PROVIDER;
    }
  });

  it('AC-S5 aborts the provider stream when the client disconnects', async () => {
    let aborted: (() => void) | undefined;
    const sawAbort = new Promise<void>((resolve) => (aborted = resolve));
    let started: (() => void) | undefined;
    const sawStart = new Promise<void>((resolve) => (started = resolve));
    const provider: ModelProvider = {
      id: 'fake',
      model: 'slow',
      complete: jest.fn(),
      async *stream(_request, signal) {
        started?.();
        yield 'first ';
        await new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve()));
        aborted?.();
      },
    };
    process.env.TRIAGE_PROVIDER = 'fake';
    const { app, url } = await start({ [FAKE_PROVIDER]: provider });
    try {
      const controller = new AbortController();
      const res = await post(url, ticket, controller.signal);
      const reader = res.body?.getReader();
      await sawStart;
      await reader?.read();
      controller.abort();
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<string>((r) => (timer = setTimeout(() => r('timeout'), 3000)));
      await expect(Promise.race([sawAbort.then(() => 'aborted'), timeout])).resolves.toBe(
        'aborted',
      );
      clearTimeout(timer);
    } finally {
      await app.close();
      delete process.env.TRIAGE_PROVIDER;
    }
  });

  it('AC-S3 never streams a ticket with personal data from the hosted model', async () => {
    const hostedStream = jest.fn();
    const hosted = { id: 'anthropic', model: 'h', complete: jest.fn(), stream: hostedStream };
    const local: ModelProvider = {
      id: 'ollama',
      model: 'l',
      complete: jest.fn(),
      async *stream() {
        yield 'local reply';
      },
    };
    const { app, url } = await start({ [HOSTED_PROVIDER]: hosted, [LOCAL_PROVIDER]: local });
    try {
      const pii = await (
        await post(url, { subject: 's', body: 'write to jane@example.com' })
      ).text();
      expect(parseSse(pii)[0]?.data).toMatchObject({ provider: 'ollama' });
      expect(hostedStream).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('falls back to complete() for a provider without stream and sends one token', async () => {
    const provider: ModelProvider = {
      id: 'fake',
      model: 'plain',
      complete: jest.fn().mockResolvedValue({ text: 'All at once', model: 'plain' }),
    };
    process.env.TRIAGE_PROVIDER = 'fake';
    const { app, url } = await start({ [FAKE_PROVIDER]: provider });
    try {
      const events = parseSse(await (await post(url, ticket)).text());
      expect(events.map((e) => e.event)).toEqual(['meta', 'token', 'done']);
    } finally {
      await app.close();
      delete process.env.TRIAGE_PROVIDER;
    }
  });
});
