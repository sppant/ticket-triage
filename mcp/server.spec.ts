import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import fixture from '../src/retrieval/__fixtures__/vectors.json';
import { KnowledgeBase } from '../src/retrieval/retriever';
import { createServer } from './server';
import { createAuditClient, type AuditSource } from './audit-client';

const articles = fixture.articles.map(({ id, title, text }) => ({ id, title, text }));
const vectors = new Map<string, number[]>([
  ...fixture.articles.map((a) => [`${a.title}\n${a.text}`, a.vector] as [string, number[]]),
  ...Object.values(fixture.queries).map((q) => [q.text, q.vector] as [string, number[]]),
]);
const embedder = {
  embedDocuments: async (texts: string[]) => texts.map((t) => vectors.get(t) as number[]),
  embedQuery: async (t: string) => vectors.get(t) as number[],
};

async function connect(kb: KnowledgeBase, audit?: AuditSource): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createServer(kb, audit).connect(serverTransport);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientTransport);
  return client;
}

function parse(result: Awaited<ReturnType<Client['callTool']>>): {
  retrieval: string;
  results: { id: string; title: string; text: string }[];
} {
  const content = result.content as { type: string; text?: string }[];
  return JSON.parse(content[0]?.text ?? '{}');
}

describe('MCP server', () => {
  const clients: Client[] = [];
  async function start(kb: KnowledgeBase, audit?: AuditSource): Promise<Client> {
    const c = await connect(kb, audit);
    clients.push(c);
    return c;
  }
  afterEach(async () => {
    await Promise.all(clients.splice(0).map((c) => c.close()));
  });

  it('AC-M1: lists exactly two read-only tools; search_knowledge_base takes a string query', async () => {
    const client = await start(new KnowledgeBase(articles));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['list_audit_events', 'search_knowledge_base']);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    const search = tools.find((t) => t.name === 'search_knowledge_base');
    expect(search?.inputSchema.properties?.query).toMatchObject({ type: 'string' });
    expect(search?.inputSchema.required).toEqual(['query']);
  });

  it('AC-M2: returns at most 3 articles ranked by embedding similarity, with the mode', async () => {
    const kb = new KnowledgeBase(articles, embedder);
    await kb.init();
    const client = await start(kb);
    const out = parse(
      await client.callTool({
        name: 'search_knowledge_base',
        arguments: { query: fixture.queries.billing.text },
      }),
    );
    expect(out.retrieval).toBe('embedding');
    expect(out.results.map((a) => a.id)).toEqual(['a-billing', 'a-mixed', 'a-bugs']);
    expect(Object.keys(out.results[0] ?? {}).sort()).toEqual(['id', 'text', 'title']);
  });

  it('AC-M2/K5: falls back to keyword search without an embedding model', async () => {
    const client = await start(new KnowledgeBase(articles));
    const out = parse(
      await client.callTool({
        name: 'search_knowledge_base',
        arguments: { query: 'refund for a charge' },
      }),
    );
    expect(out.retrieval).toBe('keyword');
    expect(out.results.map((a) => a.id)).toEqual(['a-billing']);
  });

  it('AC-M3: no match is an empty list, an empty query is an error result', async () => {
    const client = await start(new KnowledgeBase(articles));
    const none = await client.callTool({
      name: 'search_knowledge_base',
      arguments: { query: 'zzzunmatched' },
    });
    expect(none.isError).toBeFalsy();
    expect(parse(none).results).toEqual([]);

    const empty = await client.callTool({
      name: 'search_knowledge_base',
      arguments: { query: '  ' },
    });
    expect(empty.isError).toBe(true);
  });

  describe('list_audit_events (AC-T6)', () => {
    const events = [
      { id: 'e2', action: 'approve', ticketId: 'T-1001' },
      { id: 'e1', action: 'edit', ticketId: 'T-1001' },
    ];
    const text = (r: Awaited<ReturnType<Client['callTool']>>): string =>
      (r.content as { text: string }[])[0]?.text ?? '';

    it('passes ticket_id and limit to the source and returns the events as JSON', async () => {
      const list = jest.fn().mockResolvedValue(events);
      const client = await start(new KnowledgeBase(articles), { list });
      const result = await client.callTool({
        name: 'list_audit_events',
        arguments: { ticket_id: 'T-1001', limit: 5 },
      });
      expect(result.isError).toBeFalsy();
      expect(JSON.parse(text(result))).toEqual({ events });
      expect(list).toHaveBeenCalledWith({ ticketId: 'T-1001', limit: 5 });
    });

    it('rejects a limit outside 1-500', async () => {
      const list = jest.fn().mockResolvedValue([]);
      const client = await start(new KnowledgeBase(articles), { list });
      const result = await client.callTool({
        name: 'list_audit_events',
        arguments: { limit: 501 },
      });
      expect(result.isError).toBe(true);
      expect(list).not.toHaveBeenCalled();
    });

    it('returns an error result, not a crash, when the API is unreachable', async () => {
      const list = jest
        .fn()
        .mockRejectedValue(new Error('Could not reach the API at http://x. Is it running?'));
      const client = await start(new KnowledgeBase(articles), { list });
      const result = await client.callTool({ name: 'list_audit_events', arguments: {} });
      expect(result.isError).toBe(true);
      expect(text(result)).toContain('Could not reach the API');
    });

    it('returns an error result when no audit source is configured', async () => {
      const client = await start(new KnowledgeBase(articles));
      const result = await client.callTool({ name: 'list_audit_events', arguments: {} });
      expect(result.isError).toBe(true);
    });
  });
});

describe('audit client (AC-M4)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('makes one GET to /audit with the query in the URL and no body', async () => {
    const spy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ events: [{ id: 'e1' }] }));
    const events = await createAuditClient('http://api:3001/').list({ ticketId: 'T-1', limit: 3 });
    expect(events).toEqual([{ id: 'e1' }]);
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0] as [URL, RequestInit | undefined];
    expect(url.toString()).toBe('http://api:3001/audit?ticketId=T-1&limit=3');
    expect(init?.method).toBeUndefined();
    expect(init?.body).toBeUndefined();
  });

  it('turns network failures, HTTP errors and odd bodies into plain errors', async () => {
    const client = createAuditClient('http://api:3001');
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    await expect(client.list({})).rejects.toThrow('Could not reach the API at http://api:3001');
    jest.restoreAllMocks();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('no', { status: 500 }));
    await expect(client.list({})).rejects.toThrow('HTTP 500');
    jest.restoreAllMocks();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ nope: true }));
    await expect(client.list({})).rejects.toThrow('unexpected');
  });
});
