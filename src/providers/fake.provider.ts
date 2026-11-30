import type { CompletionRequest, CompletionResult, ModelProvider } from '../contracts';

export interface FakeProviderOptions {
  /** Pause before each streamed piece, in ms (default 0). Only for demos and browser tests. */
  streamDelayMs?: number;
}

/**
 * Deterministic keyword-based test double (AC-R7). No network, no randomness,
 * no timestamps. If help-center articles are in the prompt, the reply mentions the first one's
 * title so tests can see that retrieval reached the model. Only the ticket text after the last "Ticket:" marker of the
 * user prompt is inspected, so system-prompt wording cannot influence it.
 */
export class FakeProvider implements ModelProvider {
  readonly id = 'fake' as const;
  readonly model = 'fake-1';
  private readonly streamDelayMs: number;

  constructor(options: FakeProviderOptions = {}) {
    this.streamDelayMs = options.streamDelayMs ?? 0;
  }

  complete(request: CompletionRequest): Promise<CompletionResult> {
    const { category, priority, draft_reply } = this.answer(request);
    return Promise.resolve({
      text: JSON.stringify({ category, priority, draft_reply }),
      model: this.model,
    });
  }

  /** Yields the same reply as `complete`, one word at a time (AC-S2). */
  async *stream(request: CompletionRequest, signal?: AbortSignal): AsyncIterable<string> {
    const words = this.answer(request).draft_reply.split(' ');
    for (const [i, word] of words.entries()) {
      if (this.streamDelayMs > 0) await pause(this.streamDelayMs, signal);
      if (signal?.aborted) return;
      yield i < words.length - 1 ? `${word} ` : word;
    }
  }

  private answer(request: CompletionRequest): {
    category: string;
    priority: string;
    draft_reply: string;
  } {
    const marker = request.user.lastIndexOf('Ticket:');
    const source = /^\[1\] (.+)$/m.exec(marker >= 0 ? request.user.slice(0, marker) : '')?.[1];
    const text = (marker >= 0 ? request.user.slice(marker) : request.user).toLowerCase();
    const category = classify(text);
    const priority = prioritize(text);
    const draft_reply = `Thanks for reaching out. We have logged your ${category.replace('_', ' ')} request and will follow up soon.${source ? ` See: ${source}.` : ''}`;
    return { category, priority, draft_reply };
  }
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

function classify(text: string): string {
  if (/invoice|charge|refund|payment/.test(text)) return 'billing';
  if (/error|crash|bug|broken/.test(text)) return 'bug';
  if (/feature|would be nice|please add/.test(text)) return 'feature_request';
  if (/password|login|account|email change/.test(text)) return 'account';
  return 'other';
}

function prioritize(text: string): string {
  if (/urgent|asap|down|can't|cannot/.test(text)) return 'high';
  if (/question|when you can|nice to have/.test(text)) return 'low';
  return 'medium';
}
