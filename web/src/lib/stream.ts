import { z } from 'zod';

// Same base URL as the other API calls; kept here so this module has no React dependency.
const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/$/, '');

const metaSchema = z.object({
  provider: z.string(),
  model: z.string(),
  route_reason: z.string(),
  sources: z.array(z.string()),
  retrieval: z.enum(['embedding', 'keyword']),
});
const eventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('meta'), data: metaSchema }),
  z.object({ event: z.literal('token'), data: z.object({ text: z.string() }) }),
  z.object({
    event: z.literal('done'),
    data: z.object({ text: z.string(), latency_ms: z.number(), first_token_ms: z.number() }),
  }),
  z.object({ event: z.literal('error'), data: z.object({ message: z.string() }) }),
]);
export type StreamEvent = z.infer<typeof eventSchema>;
export type StreamMeta = z.infer<typeof metaSchema>;

/**
 * Incremental Server-Sent Events parser: feed it text as it arrives, get complete events back.
 * A block is `event: name` and `data: json` lines ended by a blank line; blocks can be split across
 * chunks anywhere. Blocks that are not valid events are skipped.
 */
export class SseParser {
  private buffer = '';

  push(chunk: string): StreamEvent[] {
    this.buffer += chunk.replace(/\r\n/g, '\n');
    const blocks = this.buffer.split('\n\n');
    this.buffer = blocks.pop() ?? '';
    const events: StreamEvent[] = [];
    for (const block of blocks) {
      const event = /^event: ?(.*)$/m.exec(block)?.[1];
      const data = /^data: ?(.*)$/m.exec(block)?.[1];
      if (event === undefined || data === undefined) continue;
      try {
        const parsed = eventSchema.safeParse({ event, data: JSON.parse(data) });
        if (parsed.success) events.push(parsed.data);
      } catch {
        // malformed JSON in a block: skip it
      }
    }
    return events;
  }
}

export type StreamEnd = 'done' | 'error' | 'dropped' | 'aborted';

/**
 * Streams a draft reply from `POST /triage/stream` (AC-S8). It is a POST, so it reads the body with
 * `fetch` instead of `EventSource`. Resolves with how the stream ended; `onEvent` gets every event.
 *  - `done`/`error`: the server said so.
 *  - `dropped`: the body ended (or broke) without `done` or `error`: the connection was lost.
 *  - `aborted`: the caller aborted (Stop).
 */
export async function streamReply(
  ticket: { subject: string; body: string },
  onEvent: (event: StreamEvent) => void,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<StreamEnd> {
  let response: Response;
  try {
    response = await fetchImpl(`${API_URL}/triage/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(ticket),
      signal,
    });
  } catch {
    if (signal.aborted) return 'aborted';
    onEvent({
      event: 'error',
      data: { message: `Could not reach the API at ${API_URL}. Check that it is running.` },
    });
    return 'error';
  }
  if (!response.ok || !response.body) {
    onEvent({
      event: 'error',
      data: { message: `The API responded with status ${response.status}.` },
    });
    return 'error';
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return 'dropped';
      for (const event of parser.push(decoder.decode(value, { stream: true }))) {
        onEvent(event);
        if (event.event === 'done') return 'done';
        if (event.event === 'error') return 'error';
      }
    }
  } catch {
    return signal.aborted ? 'aborted' : 'dropped';
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export type StreamView =
  | { status: 'idle' }
  | { status: 'streaming'; text: string; meta?: StreamMeta }
  | { status: 'done'; text: string; meta?: StreamMeta; firstTokenMs: number; latencyMs: number }
  | { status: 'stopped'; text: string; meta?: StreamMeta }
  | { status: 'error'; text: string; meta?: StreamMeta; message: string }
  | { status: 'dropped'; text: string; meta?: StreamMeta };

export type StreamAction =
  { type: 'start' } | { type: 'event'; event: StreamEvent } | { type: 'end'; how: StreamEnd };

/** State of one streamed reply (AC-S8). The text received so far is kept in every end state. */
export function streamReducer(state: StreamView, action: StreamAction): StreamView {
  if (action.type === 'start') return { status: 'streaming', text: '' };
  if (state.status !== 'streaming') return state;
  if (action.type === 'event') {
    const { event } = action;
    if (event.event === 'meta') return { ...state, meta: event.data };
    if (event.event === 'token') return { ...state, text: state.text + event.data.text };
    if (event.event === 'done') {
      return {
        status: 'done',
        text: event.data.text,
        meta: state.meta,
        firstTokenMs: event.data.first_token_ms,
        latencyMs: event.data.latency_ms,
      };
    }
    return { status: 'error', text: state.text, meta: state.meta, message: event.data.message };
  }
  if (action.how === 'aborted') return { status: 'stopped', text: state.text, meta: state.meta };
  if (action.how === 'dropped') return { status: 'dropped', text: state.text, meta: state.meta };
  return state;
}
