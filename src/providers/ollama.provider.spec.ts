import { OllamaProvider } from './ollama.provider';

const req = { system: 'SYS', user: 'SENTINEL-USER' };

function mockFetch(impl: () => Promise<Response>): jest.SpyInstance {
  return jest.spyOn(globalThis, 'fetch').mockImplementation(impl);
}

afterEach(() => jest.restoreAllMocks());

describe('OllamaProvider', () => {
  it('posts a non-streaming JSON chat request and maps tokens', async () => {
    const spy = mockFetch(() =>
      Promise.resolve(
        Response.json({
          model: 'llama3.2:1b',
          message: { content: '{"a":1}' },
          prompt_eval_count: 12,
          eval_count: 7,
        }),
      ),
    );
    const p = new OllamaProvider({ baseUrl: 'http://x:1/', model: 'llama3.2:1b' });
    const r = await p.complete(req);
    expect(r).toEqual({ text: '{"a":1}', model: 'llama3.2:1b', inputTokens: 12, outputTokens: 7 });
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://x:1/api/chat');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ stream: false, format: 'json', options: { temperature: 0 } });
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user']);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('throws without ticket text on a non-2xx response', async () => {
    mockFetch(() => Promise.resolve(new Response('SENTINEL-USER', { status: 500 })));
    const err = await new OllamaProvider({ baseUrl: 'http://x', model: 'm' })
      .complete(req)
      .catch((e: Error) => e);
    expect((err as Error).message).toContain('500');
    expect((err as Error).message).not.toContain('SENTINEL');
  });

  it('throws on network errors', async () => {
    mockFetch(() => Promise.reject(new TypeError('fetch failed SENTINEL-USER')));
    const err = await new OllamaProvider({ baseUrl: 'http://x', model: 'm' })
      .complete(req)
      .catch((e: Error) => e);
    expect((err as Error).message).not.toContain('SENTINEL');
  });
});

describe('OllamaProvider.stream (AC-S6)', () => {
  const enc = new TextEncoder();
  function streamOf(chunks: string[], onCancel?: () => void, keepOpen = false): Response {
    return new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          for (const chunk of chunks) c.enqueue(enc.encode(chunk));
          if (!keepOpen) c.close();
        },
        cancel: onCancel,
      }),
    );
  }
  async function collect(it: AsyncIterable<string>): Promise<string[]> {
    const out: string[] = [];
    for await (const piece of it) out.push(piece);
    return out;
  }
  const provider = () => new OllamaProvider({ baseUrl: 'http://x:1', model: 'm' });

  it('sends stream: true without format json and yields each content piece', async () => {
    const spy = mockFetch(() =>
      Promise.resolve(
        streamOf([
          '{"message":{"content":"Hel"}}\n{"message":{"content":"lo"}}\n',
          '{"message":{"content":""},"done":true}\n',
        ]),
      ),
    );
    expect(await collect(provider().stream(req))).toEqual(['Hel', 'lo']);
    const body = JSON.parse((spy.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ stream: true, options: { temperature: 0 } });
    expect(body).not.toHaveProperty('format');
  });

  it('handles a JSON line split across network chunks and a missing final newline', async () => {
    mockFetch(() =>
      Promise.resolve(
        streamOf(['{"message":{"con', 'tent":"Hi "}}\n{"message":{"content":"there"}}']),
      ),
    );
    expect(await collect(provider().stream(req))).toEqual(['Hi ', 'there']);
  });

  it('throws without ticket text on HTTP errors, malformed lines and error lines', async () => {
    mockFetch(() => Promise.resolve(new Response('SENTINEL-USER', { status: 500 })));
    await expect(collect(provider().stream(req))).rejects.toThrow('HTTP 500');
    jest.restoreAllMocks();
    mockFetch(() => Promise.resolve(streamOf(['SENTINEL-USER not json\n'])));
    const bad = await collect(provider().stream(req)).catch((e: Error) => e);
    expect((bad as Error).message).toBe('Ollama returned a malformed stream');
    jest.restoreAllMocks();
    mockFetch(() => Promise.resolve(streamOf(['{"error":"SENTINEL-USER"}\n'])));
    const err = await collect(provider().stream(req)).catch((e: Error) => e);
    expect((err as Error).message).not.toContain('SENTINEL');
  });

  it('passes the abort signal to fetch and cancels the body reader when the consumer stops', async () => {
    const cancel = jest.fn();
    const spy = mockFetch(() =>
      Promise.resolve(streamOf(['{"message":{"content":"a"}}\n'], cancel, true)),
    );
    const controller = new AbortController();
    for await (const piece of provider().stream(req, controller.signal)) {
      expect(piece).toBe('a');
      break;
    }
    const init = (spy.mock.calls[0] as [string, RequestInit])[1];
    expect(init.signal).toBeInstanceOf(AbortSignal);
    controller.abort();
    expect(init.signal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalled();
  });
});
