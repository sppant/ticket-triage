'use client';

import { CircleStop, Sparkles, TextCursorInput } from 'lucide-react';
import { useStreamedReply } from '@/lib/review/useStreamedReply';
import type { StreamView } from '@/lib/stream';
import { formatLatency } from '../ResultCard';
import { Button } from '../ui/Button';

interface StreamedReplyViewProps {
  view: StreamView;
  onStart: () => void;
  onStop: () => void;
  /** Copies the streamed text into the editor. */
  onUse: (text: string) => void;
  disabled?: boolean;
}

function announcement(view: StreamView): string {
  switch (view.status) {
    case 'streaming':
      return 'Writing a new draft.';
    case 'done':
      return `New draft ready, ${view.text.split(/\s+/).filter(Boolean).length} words.`;
    case 'stopped':
      return 'Draft stopped.';
    case 'error':
      return `Draft failed: ${view.message}`;
    case 'dropped':
      return 'Connection lost while writing the draft.';
    default:
      return '';
  }
}

/**
 * The AI draft as it streams in (AC-S8). Screen readers are told when it starts and when it ends,
 * not for every token: the text box is marked busy while it grows.
 */
export function StreamedReplyView({
  view,
  onStart,
  onStop,
  onUse,
  disabled,
}: StreamedReplyViewProps) {
  const streaming = view.status === 'streaming';
  const text = view.status === 'idle' ? '' : view.text;
  const meta = view.status === 'idle' ? undefined : view.meta;

  return (
    <div className="rounded-xl border border-border bg-surface-2/60 p-4" data-testid="stream">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles size={15} aria-hidden="true" />
          AI draft
        </h3>
        <div className="flex gap-2">
          {streaming ? (
            <Button variant="secondary" size="sm" onClick={onStop} data-testid="stream-stop">
              <CircleStop size={14} aria-hidden="true" />
              Stop
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              onClick={onStart}
              disabled={disabled}
              data-testid="stream-start"
            >
              {view.status === 'idle' ? 'Write a new draft' : 'Write again'}
            </Button>
          )}
          {!streaming && text && view.status !== 'error' && (
            <Button size="sm" onClick={() => onUse(text)} data-testid="stream-use">
              <TextCursorInput size={14} aria-hidden="true" />
              Use this draft
            </Button>
          )}
        </div>
      </div>
      <p role="status" aria-live="polite" className="sr-only" data-testid="stream-status">
        {announcement(view)}
      </p>
      {view.status !== 'idle' && (
        <p
          aria-busy={streaming}
          data-testid="stream-text"
          className="mt-3 min-h-12 whitespace-pre-wrap break-words rounded-lg border border-border bg-surface p-3 text-[15px] leading-7"
        >
          {text}
          {streaming && (
            <span aria-hidden="true" className="ml-0.5 inline-block animate-pulse text-muted">
              ▍
            </span>
          )}
        </p>
      )}
      {view.status === 'error' && (
        <p role="alert" className="mt-2 text-sm text-[var(--red-fg)]" data-testid="stream-error">
          The draft failed: {view.message}
          {text ? ' What was received so far is shown above.' : ''}
        </p>
      )}
      {view.status === 'dropped' && (
        <p role="alert" className="mt-2 text-sm text-[var(--red-fg)]" data-testid="stream-error">
          The connection was lost before the draft finished.
          {text ? ' What was received so far is shown above.' : ' Try again.'}
        </p>
      )}
      {view.status === 'stopped' && (
        <p className="mt-2 text-sm text-muted" data-testid="stream-stopped">
          Stopped. The text above is what was received.
        </p>
      )}
      {(meta || view.status === 'done') && (
        <p className="mt-2 text-xs text-muted" data-testid="stream-meta">
          {meta && (
            <>
              {meta.model} via {meta.provider} · {meta.route_reason}
              {meta.sources.length > 0 && ` · Sources: ${meta.sources.join(', ')}`}
            </>
          )}
          {view.status === 'done' &&
            ` · first word after ${formatLatency(view.firstTokenMs)}, finished in ${formatLatency(view.latencyMs)}`}
        </p>
      )}
    </div>
  );
}

interface StreamedReplyProps {
  ticket: { subject: string; body: string };
  onUse: (text: string) => void;
  disabled?: boolean;
}

/** Each ticket gets its own instance (the panel is keyed by ticket), so leaving a ticket stops its stream. */
export function StreamedReply({ ticket, onUse, disabled }: StreamedReplyProps) {
  const { view, start, stop } = useStreamedReply();
  return (
    <StreamedReplyView
      view={view}
      onStart={() => start({ subject: ticket.subject, body: ticket.body })}
      onStop={stop}
      onUse={onUse}
      disabled={disabled}
    />
  );
}
