import { describe, expect, it } from 'vitest';
import { SseParser, streamReducer, streamReply, type StreamEvent, type StreamView } from './stream';

const block = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const META = {
  provider: 'fake',
  model: 'fake-1',
  route_reason: 'r',
  sources: ['A'],
  retrieval: 'keyword',
};

function bodyOf(chunks: string[], { end = true } = {}): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      if (end) controller.close();
    },
  });
}
const fetchOf = (body: ReadableStream<Uint8Array> | null, status = 200) =>
  (async () => new Response(body, { status })) as unknown as typeof fetch;

describe('SseParser (AC-S8)', () => {
  it('parses events split anywhere across chunks', () => {
    const text =
      block('meta', META) + block('token', { text: 'Hi ' }) + block('token', { text: 'there' });
    for (const cut of [1, 7, 19, 40, text.length - 3]) {
      const parser = new SseParser();
      const events = [...parser.push(text.slice(0, cut)), ...parser.push(text.slice(cut))];
      expect(events.map((e) => e.event)).toEqual(['meta', 'token', 'token']);
    }
  });

  it('skips blocks that are malformed or not valid events, and handles CRLF', () => {
    const parser = new SseParser();
    const events = parser.push(
      'event: token\ndata: {nope\n\n' +
        'event: token\ndata: {"wrong":1}\n\n' +
        'event: bogus\ndata: {}\n\n' +
        ': comment\n\n' +
        block('token', { text: 'ok' }).replace(/\n/g, '\r\n'),
    );
    expect(events).toEqual([{ event: 'token', data: { text: 'ok' } }]);
  });
});

describe('streamReply', () => {
  it('reports every event and ends "done"', async () => {
    const seen: StreamEvent[] = [];
    const how = await streamReply(
      { subject: 's', body: 'b' },
      (e) => seen.push(e),
      new AbortController().signal,
      fetchOf(
        bodyOf([
          block('meta', META),
          block('token', { text: 'Hi' }),
          block('done', { text: 'Hi', latency_ms: 5, first_token_ms: 2 }),
        ]),
      ),
    );
    expect(how).toBe('done');
    expect(seen.map((e) => e.event)).toEqual(['meta', 'token', 'done']);
  });

  it('ends "dropped" when the body ends without done or error (lost connection)', async () => {
    const seen: StreamEvent[] = [];
    const how = await streamReply(
      { subject: 's', body: 'b' },
      (e) => seen.push(e),
      new AbortController().signal,
      fetchOf(bodyOf([block('token', { text: 'Hi' })])),
    );
    expect(how).toBe('dropped');
  });

  it('ends "dropped" when the body errors midway', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(block('token', { text: 'Hi' })));
        c.error(new TypeError('network error'));
      },
    });
    const how = await streamReply(
      { subject: 's', body: 'b' },
      () => undefined,
      new AbortController().signal,
      fetchOf(body),
    );
    expect(how).toBe('dropped');
  });

  it('ends "error" on an error event, an HTTP error and an unreachable API', async () => {
    const seen: StreamEvent[] = [];
    expect(
      await streamReply(
        { subject: 's', body: 'b' },
        (e) => seen.push(e),
        new AbortController().signal,
        fetchOf(bodyOf([block('error', { message: 'The model provider failed' })])),
      ),
    ).toBe('error');
    expect(
      await streamReply(
        { subject: 's', body: 'b' },
        (e) => seen.push(e),
        new AbortController().signal,
        fetchOf(null, 400),
      ),
    ).toBe('error');
    expect(
      await streamReply(
        { subject: 's', body: 'b' },
        (e) => seen.push(e),
        new AbortController().signal,
        (async () => {
          throw new TypeError('failed');
        }) as unknown as typeof fetch,
      ),
    ).toBe('error');
    expect(seen.map((e) => e.event)).toEqual(['error', 'error', 'error']);
  });

  it('ends "aborted" when the caller aborts while waiting for more tokens', async () => {
    const controller = new AbortController();
    // Like a real fetch body: after the abort, the next read fails.
    const fetchImpl = (async (_url: unknown, init: RequestInit) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(new TextEncoder().encode(block('token', { text: 'Hi' })));
            init.signal?.addEventListener('abort', () =>
              c.error(new DOMException('Aborted', 'AbortError')),
            );
          },
        }),
      )) as unknown as typeof fetch;
    const seen: StreamEvent[] = [];
    const how = await streamReply(
      { subject: 's', body: 'b' },
      (e) => {
        seen.push(e);
        controller.abort();
      },
      controller.signal,
      fetchImpl,
    );
    expect(how).toBe('aborted');
    expect(seen).toHaveLength(1);
  });
});

describe('streamReducer (AC-S8)', () => {
  const run = (
    actions: Parameters<typeof streamReducer>[1][],
    from: StreamView = { status: 'idle' },
  ) => actions.reduce(streamReducer, from);
  const token = (text: string) =>
    ({ type: 'event', event: { event: 'token', data: { text } } }) as const;

  it('grows the text token by token and finishes with the server text', () => {
    const mid = run([
      { type: 'start' },
      { type: 'event', event: { event: 'meta', data: META as never } },
      token('Hel'),
      token('lo'),
    ]);
    expect(mid).toMatchObject({ status: 'streaming', text: 'Hello' });
    const end = run(
      [
        {
          type: 'event',
          event: { event: 'done', data: { text: 'Hello', latency_ms: 9, first_token_ms: 3 } },
        },
      ],
      mid,
    );
    expect(end).toMatchObject({ status: 'done', text: 'Hello', firstTokenMs: 3, latencyMs: 9 });
  });

  it('Stop keeps the text received so far', () => {
    expect(run([{ type: 'start' }, token('Hel'), { type: 'end', how: 'aborted' }])).toMatchObject({
      status: 'stopped',
      text: 'Hel',
    });
  });

  it('an error event and a dropped connection keep the text and say what happened', () => {
    expect(
      run([
        { type: 'start' },
        token('Hel'),
        { type: 'event', event: { event: 'error', data: { message: 'boom' } } },
      ]),
    ).toMatchObject({ status: 'error', text: 'Hel', message: 'boom' });
    expect(run([{ type: 'start' }, token('Hel'), { type: 'end', how: 'dropped' }])).toMatchObject({
      status: 'dropped',
      text: 'Hel',
    });
  });

  it('ignores late events after the stream ended, and a new start clears the text', () => {
    const stopped = run([
      { type: 'start' },
      token('Hel'),
      { type: 'end', how: 'aborted' },
      token('late'),
    ]);
    expect(stopped).toMatchObject({ status: 'stopped', text: 'Hel' });
    expect(run([{ type: 'start' }], stopped)).toEqual({ status: 'streaming', text: '' });
  });
});
