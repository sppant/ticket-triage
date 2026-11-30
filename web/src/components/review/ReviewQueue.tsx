import clsx from 'clsx';
import { Eye, LoaderCircle } from 'lucide-react';
import type { DisplayTicket } from '@/lib/review/store';
import type { PresenceEntry } from '@/lib/review/protocol';
import { formatNames } from '@/lib/review/format';
import { CATEGORY_META } from '../ResultCard';
import { Badge } from '../ui/Badge';
import { StatusBadge } from './status';

interface ReviewQueueProps {
  tickets: DisplayTicket[];
  selectedId: string | null;
  presence: PresenceEntry[];
  /** Presence id of this browser, so "you" is not listed as a viewer. */
  youId?: string;
  onSelect: (id: string) => void;
}

/** The queue on the left (AC-W11): one button per ticket, operable by keyboard. */
export function ReviewQueue({ tickets, selectedId, presence, youId, onSelect }: ReviewQueueProps) {
  const pendingCount = tickets.filter((t) => t.status === 'pending').length;
  return (
    <section aria-labelledby="queue-heading" data-testid="queue">
      <div className="mb-3 flex items-baseline justify-between">
        <h2
          id="queue-heading"
          className="text-xs font-semibold uppercase tracking-wider text-muted"
        >
          Review queue
        </h2>
        <span className="text-xs text-muted" data-testid="queue-count">
          {pendingCount} pending of {tickets.length}
        </span>
      </div>
      {tickets.length === 0 ? (
        <p className="text-sm text-muted">No tickets in the queue.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {tickets.map((ticket) => {
            const viewers = presence
              .filter((p) => p.ticketId === ticket.id && p.id !== youId)
              .map((p) => p.name);
            const category = CATEGORY_META[ticket.category];
            const selected = ticket.id === selectedId;
            return (
              <li key={ticket.id}>
                <button
                  type="button"
                  onClick={() => onSelect(ticket.id)}
                  aria-current={selected ? 'true' : undefined}
                  data-testid={`queue-item-${ticket.id}`}
                  className={clsx(
                    'flex w-full flex-col gap-2 rounded-xl border bg-surface px-3.5 py-3 text-left shadow-sm transition-colors duration-150 hover:border-accent',
                    selected ? 'border-accent bg-accent-soft' : 'border-border',
                  )}
                >
                  <span className="line-clamp-2 text-sm font-medium">{ticket.subject}</span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={ticket.status} />
                    <Badge tone={category.tone} icon={category.icon}>
                      {category.label}
                    </Badge>
                    {ticket.pending && (
                      <span className="inline-flex items-center gap-1 text-xs text-muted">
                        <LoaderCircle size={12} aria-hidden="true" className="animate-spin" />
                        Saving
                      </span>
                    )}
                  </span>
                  {viewers.length > 0 && (
                    <span
                      className="flex items-center gap-1.5 text-xs text-muted"
                      data-testid={`viewers-${ticket.id}`}
                    >
                      <Eye size={12} aria-hidden="true" />
                      {formatNames(viewers)} viewing
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
