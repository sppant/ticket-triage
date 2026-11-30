import { Logger } from '@nestjs/common';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace';
import type { NodeSDK } from '@opentelemetry/sdk-node';
import type { ModelProvider, StreamEvent } from '../contracts';
import { TelemetryService } from '../observability/telemetry.service';
import { createTracingSdk } from '../observability/tracing.config';
import { waitForSpans } from '../observability/test-utils';
import { KnowledgeBase } from '../retrieval/retriever';
import type { Router } from '../router/router';
import { TriageService } from './triage.service';

describe('TriageService.stream spans (AC-O5, AC-O7)', () => {
  const exporter = new InMemorySpanExporter();
  let sdk: NodeSDK;
  beforeAll(() => {
    sdk = createTracingSdk({}, [new SimpleSpanProcessor({ exporter })]);
    sdk.start();
  });
  afterAll(async () => {
    await sdk.shutdown();
  });
  beforeEach(() => {
    exporter.reset();
    // The service logs a warning when a stream fails; keep test output quiet.
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  function service(provider: ModelProvider): TriageService {
    const router = { decide: () => ({ provider, reason: 'test' }) } as unknown as Router;
    return new TriageService(router, new TelemetryService(), new KnowledgeBase([]));
  }
  const ticket = { subject: 'SENTINEL-SUBJECT', body: 'SENTINEL-BODY' };

  it('records provider, model, first token time, token count and outcome "done"', async () => {
    const provider: ModelProvider = {
      id: 'fake',
      model: 'm',
      complete: jest.fn(),
      async *stream() {
        yield 'SENTINEL-';
        yield 'REPLY';
      },
    };
    const events: StreamEvent[] = [];
    await service(provider).stream(ticket, new AbortController().signal, (e) => events.push(e));
    expect(events.map((e) => e.event)).toEqual(['meta', 'token', 'token', 'done']);
    const [span] = await waitForSpans(exporter, 1);
    expect(span?.name).toBe('triage.stream');
    expect(span?.attributes).toMatchObject({
      'llm.provider': 'fake',
      'llm.model': 'm',
      'stream.outcome': 'done',
      'stream.tokens': 2,
    });
    expect(span?.attributes['stream.first_token_ms']).toEqual(expect.any(Number));
    expect(JSON.stringify(span?.attributes)).not.toContain('SENTINEL');
  });

  it('records outcome "error" and no done event when the provider throws', async () => {
    const provider: ModelProvider = {
      id: 'fake',
      model: 'm',
      complete: jest.fn(),
      // eslint-disable-next-line require-yield
      async *stream() {
        throw new Error('SENTINEL-BODY');
      },
    };
    const events: StreamEvent[] = [];
    await service(provider).stream(ticket, new AbortController().signal, (e) => events.push(e));
    expect(events.map((e) => e.event)).toEqual(['meta', 'error']);
    const [span] = await waitForSpans(exporter, 1);
    expect(span?.attributes).toMatchObject({ 'stream.outcome': 'error', 'error.type': 'Error' });
    expect(JSON.stringify([span?.attributes, events])).not.toContain('SENTINEL');
  });

  it('records outcome "aborted" and sends no done or error when the signal aborts', async () => {
    const controller = new AbortController();
    const provider: ModelProvider = {
      id: 'fake',
      model: 'm',
      complete: jest.fn(),
      async *stream() {
        yield 'a';
        controller.abort();
        yield 'b';
      },
    };
    const events: StreamEvent[] = [];
    await service(provider).stream(ticket, controller.signal, (e) => events.push(e));
    expect(events.map((e) => e.event)).toEqual(['meta', 'token']);
    const [span] = await waitForSpans(exporter, 1);
    expect(span?.attributes['stream.outcome']).toBe('aborted');
  });

  it('treats an empty reply as an error', async () => {
    const provider: ModelProvider = {
      id: 'fake',
      model: 'm',
      complete: jest.fn(),
      async *stream() {
        yield '  ';
      },
    };
    const events: StreamEvent[] = [];
    await service(provider).stream(ticket, new AbortController().signal, (e) => events.push(e));
    expect(events.map((e) => e.event)).toEqual(['meta', 'token', 'error']);
  });
});
