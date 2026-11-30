'use client';

import { useCallback, useEffect, useReducer, useRef } from 'react';
import { streamReducer, streamReply, type StreamView } from '@/lib/stream';

/** Runs one streamed reply at a time; starting again or unmounting aborts the one in flight. */
export function useStreamedReply(): {
  view: StreamView;
  start: (ticket: { subject: string; body: string }) => void;
  stop: () => void;
} {
  const [view, dispatch] = useReducer(streamReducer, { status: 'idle' } as StreamView);
  const current = useRef<AbortController | null>(null);

  const start = useCallback((ticket: { subject: string; body: string }) => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    dispatch({ type: 'start' });
    void streamReply(ticket, (event) => dispatch({ type: 'event', event }), controller.signal).then(
      (how) => {
        // A replaced stream ends "aborted" after the new one has started: ignore it.
        if (current.current === controller) dispatch({ type: 'end', how });
      },
    );
  }, []);

  const stop = useCallback(() => current.current?.abort(), []);
  useEffect(() => () => current.current?.abort(), []);
  return { view, start, stop };
}
