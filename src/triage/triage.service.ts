import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import type { StreamEvent, Ticket, TriageResponse } from '../contracts';
import { Telemetry } from '../observability/telemetry';
import { KnowledgeBase } from '../retrieval/retriever';
import { Router } from '../router/router';
import { InvalidModelOutputError, buildReplyPrompt, runTriage, type TriageRun } from './run-triage';

@Injectable()
export class TriageService {
  private readonly logger = new Logger(TriageService.name);

  constructor(
    private readonly router: Router,
    private readonly telemetry: Telemetry,
    private readonly knowledge: KnowledgeBase,
  ) {}

  triage(ticket: Ticket): Promise<TriageResponse> {
    return this.telemetry.span('triage.request', {}, async () => {
      const { provider, reason } = this.router.decide(ticket);
      const started = performance.now();
      // Retrieval never throws: it falls back to keyword search. Ticket text is not logged.
      const retrieved = await this.knowledge.retrieve(`${ticket.subject}\n${ticket.body}`);
      let run: TriageRun;
      try {
        run = await this.telemetry.span(
          'model.call',
          { 'llm.provider': provider.id, 'llm.model': provider.model },
          async (span) => {
            const result = await runTriage(provider, ticket, retrieved.articles);
            const { inputTokens, outputTokens } = result.completion;
            span.setAttributes({
              'llm.latency_ms': Math.round(performance.now() - started),
              ...(inputTokens !== undefined && { 'llm.input_tokens': inputTokens }),
              ...(outputTokens !== undefined && { 'llm.output_tokens': outputTokens }),
            });
            return result;
          },
        );
      } catch (err) {
        // Log only the error class and provider: never ticket content.
        this.logger.warn(
          `triage failed provider=${provider.id} error=${err instanceof Error ? err.name : 'unknown'}`,
        );
        throw new BadGatewayException(
          err instanceof InvalidModelOutputError
            ? 'The model returned an invalid response'
            : 'The model provider failed',
        );
      }
      return {
        ...run.output,
        model: run.completion.model,
        latency_ms: Math.round(performance.now() - started),
        provider: provider.id,
        route_reason: reason,
        sources: retrieved.articles.map((a) => a.title),
        retrieval: retrieved.mode,
      };
    });
  }

  /**
   * Streams a draft reply for the ticket (AC-S1). Events go to `emit` in order: meta, token..., then
   * done or error. Aborting `signal` (client left, Stop pressed) ends it quietly with no done. The span
   * records timing and counts only, never ticket or reply text (AC-O5, AC-O7).
   */
  stream(ticket: Ticket, signal: AbortSignal, emit: (event: StreamEvent) => void): Promise<void> {
    return this.telemetry.span('triage.stream', {}, async (span) => {
      const { provider, reason } = this.router.decide(ticket);
      span.setAttributes({ 'llm.provider': provider.id, 'llm.model': provider.model });
      const started = performance.now();
      let tokens = 0;
      let firstTokenMs = 0;
      let text = '';
      const finish = (outcome: 'done' | 'error' | 'aborted'): void =>
        span.setAttributes({
          'stream.outcome': outcome,
          'stream.tokens': tokens,
          'stream.first_token_ms': firstTokenMs,
        });
      try {
        const retrieved = await this.knowledge.retrieve(`${ticket.subject}\n${ticket.body}`);
        if (signal.aborted) return finish('aborted');
        emit({
          event: 'meta',
          data: {
            provider: provider.id,
            model: provider.model,
            route_reason: reason,
            sources: retrieved.articles.map((a) => a.title),
            retrieval: retrieved.mode,
          },
        });
        const request = buildReplyPrompt(ticket, retrieved.articles);
        const pieces = provider.stream
          ? provider.stream(request, signal)
          : singlePiece(provider.complete(request));
        for await (const piece of pieces) {
          if (signal.aborted) return finish('aborted');
          if (!piece) continue;
          if (tokens === 0) firstTokenMs = Math.round(performance.now() - started);
          tokens += 1;
          text += piece;
          emit({ event: 'token', data: { text: piece } });
        }
        if (signal.aborted) return finish('aborted');
        if (!text.trim()) throw new Error('The model returned an empty reply');
        emit({
          event: 'done',
          data: {
            text,
            latency_ms: Math.round(performance.now() - started),
            first_token_ms: firstTokenMs,
          },
        });
        finish('done');
      } catch (err) {
        if (signal.aborted) return finish('aborted');
        // Log only the error class and provider: never ticket content.
        this.logger.warn(
          `stream failed provider=${provider.id} error=${err instanceof Error ? err.name : 'unknown'}`,
        );
        span.setAttributes({ 'error.type': err instanceof Error ? err.name : 'UnknownError' });
        emit({ event: 'error', data: { message: 'The model provider failed' } });
        finish('error');
      }
    });
  }
}

async function* singlePiece(result: Promise<{ text: string }>): AsyncIterable<string> {
  yield (await result).text;
}
