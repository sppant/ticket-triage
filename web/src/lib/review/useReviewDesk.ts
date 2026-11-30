'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ReviewClient, reviewSocketUrl, type SocketLike } from './client';
import { selectTickets, type DeskState, type DisplayTicket } from './store';

const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/$/, '');

export interface ReviewDesk {
  client: ReviewClient;
  state: DeskState;
  tickets: DisplayTicket[];
}

/**
 * Connects the page to the review socket for as long as it is mounted. All behaviour lives in
 * `ReviewClient`; this hook only subscribes React to it. Use `key={name}` to start over after the
 * display name changes.
 */
export function useReviewDesk(name: string): ReviewDesk {
  const [client] = useState(
    () =>
      new ReviewClient({
        url: reviewSocketUrl(API_URL),
        name,
        // The browser WebSocket has the handlers ReviewClient uses.
        createSocket: (url) => new WebSocket(url) as SocketLike,
      }),
  );
  useEffect(() => {
    client.connect();
    return () => client.close();
  }, [client]);
  const state = useSyncExternalStore(client.subscribe, client.getState, client.getState);
  const tickets = useMemo(() => selectTickets(state), [state]);
  return { client, state, tickets };
}
