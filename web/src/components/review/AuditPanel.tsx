import { ScrollText } from 'lucide-react';
import { formatTime } from '@/lib/review/format';
import type { AuditEvent } from '@/lib/review/protocol';
import { Badge } from '../ui/Badge';
import { STATUS_META } from './status';

const VERB = { edit: 'edited', approve: 'approved', reject: 'rejected' } as const;

function ActionBadge({ action }: { action: AuditEvent['action'] }) {
  if (action === 'edit') return <Badge tone="blue">Edit</Badge>;
  const meta = STATUS_META[action === 'approve' ? 'approved' : 'rejected'];
  return (
    <Badge tone={meta.tone} icon={meta.icon}>
      {action === 'approve' ? 'Approve' : 'Reject'}
    </Badge>
  );
}

/** Human decisions, newest first (AC-T4). Edits expand to show the text before and after. */
export function AuditPanel({ events }: { events: AuditEvent[] }) {
  return (
    <section aria-labelledby="audit-heading" data-testid="audit">
      <h2
        id="audit-heading"
        className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted"
      >
        <ScrollText size={14} aria-hidden="true" />
        Audit log
      </h2>
      {events.length === 0 ? (
        <p className="text-sm text-muted">No decisions yet.</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {events.map((e) => (
            <li
              key={e.id}
              data-testid="audit-event"
              className="rounded-xl border border-border bg-surface px-3 py-2.5 text-sm shadow-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <ActionBadge action={e.action} />
                <time dateTime={e.at} className="text-xs tabular-nums text-muted">
                  {formatTime(e.at)}
                </time>
              </div>
              <p className="mt-1.5 break-words">
                <span className="font-medium">{e.reviewer}</span> {VERB[e.action]}{' '}
                <span className="text-muted">{e.subject}</span>
              </p>
              {e.action === 'edit' && (
                <details className="mt-1.5 text-xs">
                  <summary className="cursor-pointer text-accent-text">Show change</summary>
                  <dl className="mt-1.5 grid gap-1.5">
                    <div>
                      <dt className="font-semibold text-muted">Before</dt>
                      <dd className="whitespace-pre-wrap break-words rounded-md bg-surface-2 p-2">
                        {e.before}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-muted">After</dt>
                      <dd className="whitespace-pre-wrap break-words rounded-md bg-surface-2 p-2">
                        {e.after}
                      </dd>
                    </div>
                  </dl>
                </details>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
