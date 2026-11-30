import type { CompletionRequest, CompletionResult, ModelProvider } from '../contracts';

export interface OllamaProviderOptions {
  baseUrl: string;
  model: string;
  timeoutMs?: number;
}

interface OllamaStreamLine {
  message?: { content?: string };
  error?: string;
  done?: boolean;
}

interface OllamaChatResponse {
  message?: { content?: string };
  model?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

/** Local open-weight model served by Ollama (`POST /api/chat`). */
export class OllamaProvider implements ModelProvider {
  readonly id = 'ollama' as const;
  readonly model: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: OllamaProviderOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.model = options.model;
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          stream: false,
          format: 'json',
          options: { temperature: 0 },
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.user },
          ],
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.name : 'unknown error';
      throw new Error(`Ollama request failed (${reason})`, { cause: err });
    }
    if (!response.ok) {
      throw new Error(`Ollama returned HTTP ${response.status}`);
    }
    let data: OllamaChatResponse;
    try {
      data = (await response.json()) as OllamaChatResponse;
    } catch {
      throw new Error('Ollama returned a non-JSON response');
    }
    return {
      text: data.message?.content ?? '',
      model: data.model ?? this.model,
      inputTokens: data.prompt_eval_count,
      outputTokens: data.eval_count,
    };
  }

  /**
   * Streams the reply with `stream: true` (AC-S6). Ollama sends one JSON object per line; a line
   * can be split across network chunks, so bytes are buffered until a newline.
   */
  async *stream(request: CompletionRequest, signal?: AbortSignal): AsyncIterable<string> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          stream: true,
          options: { temperature: 0 },
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.user },
          ],
        }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.name : 'unknown error';
      throw new Error(`Ollama request failed (${reason})`, { cause: err });
    }
    if (!response.ok || !response.body) {
      throw new Error(`Ollama returned HTTP ${response.status}`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split('\n');
        buffer = done ? '' : (lines.pop() ?? '');
        for (const line of lines) {
          if (!line.trim()) continue;
          const piece = parseStreamLine(line);
          if (piece) yield piece;
        }
        if (done) return;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  }
}

function parseStreamLine(line: string): string {
  let parsed: OllamaStreamLine;
  try {
    parsed = JSON.parse(line) as OllamaStreamLine;
  } catch {
    throw new Error('Ollama returned a malformed stream');
  }
  if (parsed.error) throw new Error('Ollama reported an error while streaming');
  return parsed.message?.content ?? '';
}
