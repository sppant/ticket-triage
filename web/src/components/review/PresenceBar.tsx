import { Pencil, Users } from 'lucide-react';
import { useState } from 'react';
import { initials } from '@/lib/review/format';
import type { PresenceEntry } from '@/lib/review/protocol';

interface PresenceBarProps {
  presence: PresenceEntry[];
  youId?: string;
  /** Subject lines by ticket id, to say where each person is. */
  titles: Record<string, string>;
}

/**
 * Who is online and where (AC-W12). The visible list is not a live region: only people joining or
 * leaving are announced, politely, so moving between tickets does not chatter at screen readers.
 */
export function PresenceBar({ presence, youId, titles }: PresenceBarProps) {
  const [announcement, setAnnouncement] = useState('');
  const [known, setKnown] = useState<Record<string, string> | null>(null);

  // Compare with the people we saw last time while rendering (no effect needed): the first render
  // only records who is here, later renders announce who joined or left.
  const now = Object.fromEntries(presence.map((p) => [p.id, p.name]));
  const signature = JSON.stringify(now);
  if (JSON.stringify(known) !== signature) {
    if (known) {
      const parts = [
        ...Object.entries(now)
          .filter(([id]) => !(id in known))
          .map(([, n]) => `${n} joined`),
        ...Object.entries(known)
          .filter(([id]) => !(id in now))
          .map(([, n]) => `${n} left`),
      ];
      if (parts.length > 0) setAnnouncement(parts.join('. '));
    }
    setKnown(now);
  }

  return (
    <section aria-labelledby="presence-heading" data-testid="presence">
      <h2
        id="presence-heading"
        className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted"
      >
        <Users size={14} aria-hidden="true" />
        Online <span data-testid="presence-count">({presence.length})</span>
      </h2>
      <p role="status" aria-live="polite" className="sr-only" data-testid="presence-announcement">
        {announcement}
      </p>
      <ul className="flex flex-col gap-2">
        {presence.map((p) => {
          const where = p.ticketId ? (titles[p.ticketId] ?? p.ticketId) : null;
          return (
            <li
              key={p.id}
              data-testid="presence-entry"
              className="flex items-center gap-2.5 rounded-xl border border-border bg-surface px-3 py-2 shadow-sm"
            >
              <span
                aria-hidden="true"
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent-text"
              >
                {initials(p.name)}
              </span>
              <span className="min-w-0 text-sm">
                <span className="block truncate font-medium">
                  {p.name}
                  {p.id === youId && <span className="font-normal text-muted"> (you)</span>}
                </span>
                <span className="block truncate text-xs text-muted">
                  {where ? (
                    <>
                      {p.editing ? (
                        <Pencil size={11} aria-hidden="true" className="mr-1 inline" />
                      ) : null}
                      {p.editing ? 'Editing' : 'Viewing'}: {where}
                    </>
                  ) : (
                    'Not viewing a ticket'
                  )}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
