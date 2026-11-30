import { modelOutputSchema } from '../contracts';
import { buildPrompt } from '../triage/run-triage';
import { FakeProvider } from './fake.provider';

async function run(subject: string, body: string) {
  const res = await new FakeProvider().complete(buildPrompt({ subject, body }));
  return { res, out: modelOutputSchema.parse(JSON.parse(res.text)) };
}

describe('FakeProvider', () => {
  it('AC-R7 is deterministic', async () => {
    const a = await run('Invoice', 'I was charged twice');
    const b = await run('Invoice', 'I was charged twice');
    expect(a.res).toEqual(b.res);
  });

  it('AC-R7 reports model fake-1 and no token counts', async () => {
    const { res } = await run('x', 'y');
    expect(res.model).toBe('fake-1');
    expect(res.inputTokens).toBeUndefined();
    expect(res.outputTokens).toBeUndefined();
  });

  it.each([
    ['Refund', 'please refund me', 'billing', 'medium'],
    ['App', 'it crashes on start, urgent', 'bug', 'high'],
    ['Idea', 'it would be nice to have dark mode', 'feature_request', 'low'],
    ['Login', 'I forgot my password', 'account', 'medium'],
    ['Hello', 'just saying thanks', 'other', 'medium'],
  ])('classifies %s / %s', async (s, b, category, priority) => {
    const { out } = await run(s, b);
    expect(out.category).toBe(category);
    expect(out.priority).toBe(priority);
  });

  it('ignores wording of the system prompt (example ticket is not matched)', async () => {
    const { out } = await run('Hi', 'hello there');
    expect(out.category).toBe('other');
  });

  it('AC-K6 mentions the first retrieved article, and only that article', async () => {
    const user =
      '[1] Refund policy\ntext\n\n[2] Invoices\ntext\n\nTicket:\nSubject: s\nBody: b\nAnswer:';
    const r = await new FakeProvider().complete({ system: 's', user });
    expect(JSON.parse(r.text).draft_reply).toContain('See: Refund policy.');
    const none = await new FakeProvider().complete({ system: 's', user: 'Ticket:\nBody: b' });
    expect(JSON.parse(none.text).draft_reply).not.toContain('See:');
  });
});

describe('FakeProvider.stream (AC-S2)', () => {
  const request = { system: 's', user: 'Ticket:\nSubject: Double charge\nBody: refund me\nReply:' };

  async function collect(p: FakeProvider, signal?: AbortSignal): Promise<string[]> {
    const out: string[] = [];
    for await (const piece of p.stream(request, signal)) out.push(piece);
    return out;
  }

  it('is deterministic and joins to the same reply as complete()', async () => {
    const p = new FakeProvider();
    const first = await collect(p);
    expect(first.length).toBeGreaterThan(5);
    expect(await collect(p)).toEqual(first);
    const complete = JSON.parse((await p.complete(request)).text) as { draft_reply: string };
    expect(first.join('')).toBe(complete.draft_reply);
  });

  it('stops when the signal aborts', async () => {
    const controller = new AbortController();
    const p = new FakeProvider({ streamDelayMs: 5 });
    const out: string[] = [];
    for await (const piece of p.stream(request, controller.signal)) {
      out.push(piece);
      if (out.length === 2) controller.abort();
    }
    expect(out).toHaveLength(2);
  });
});
