'use client';

import { AlertCircle, CloudOff, Info, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { readName, saveName, subscribeName } from '@/lib/review/reviewerName';
import { useReviewDesk } from '@/lib/review/useReviewDesk';
import { Button } from '../ui/Button';
import { AuditPanel } from './AuditPanel';
import { ConflictDialog } from './ConflictDialog';
import { NameGate } from './NameGate';
import { PresenceBar } from './PresenceBar';
import { ReviewQueue } from './ReviewQueue';
import { TicketPanel } from './TicketPanel';

/** Entry point of /review: asks for a name once, then shows the desk. */
export function ReviewDesk() {
  // `undefined` on the server and during hydration, so the page never flashes the name form.
  const name = useSyncExternalStore(subscribeName, readName, () => undefined);

  if (name === undefined) return null;
  if (!name) return <NameGate onSubmit={saveName} />;
  return <Desk key={name} name={name} onChangeName={() => saveName(null)} />;
}

function Desk({ name, onChangeName }: { name: string; onChangeName: () => void }) {
  const { client, state, tickets } = useReviewDesk(name);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // Bumped when the reviewer takes the other version: the panel then starts over from the server's text.
  const [resets, setResets] = useState(0);

  // Open the first ticket once the queue arrives.
  const firstId = tickets[0]?.id ?? null;
  const activeId = selectedId && tickets.some((t) => t.id === selectedId) ? selectedId : firstId;
  const ticket = tickets.find((t) => t.id === activeId) ?? null;
  const connected = state.connection === 'open';

  useEffect(() => {
    if (connected) client.view(activeId, editing);
  }, [client, connected, activeId, editing]);

  // Another ticket is another text box: stop claiming to edit the previous one.
  const select = useCallback((id: string) => {
    setSelectedId(id);
    setEditing(false);
  }, []);

  const titles = useMemo(
    () => Object.fromEntries(tickets.map((t) => [t.id, t.subject])),
    [tickets],
  );
  const youId = state.you?.id;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="text-muted">
          Reviewing as{' '}
          <strong className="font-semibold text-fg" data-testid="you">
            {name}
          </strong>
        </p>
        <Button variant="ghost" size="sm" onClick={onChangeName} data-testid="change-name">
          Change name
        </Button>
      </div>

      {!connected && (
        <p
          role="status"
          data-testid="connection-banner"
          className="mb-4 flex items-center gap-2 rounded-xl border border-border bg-surface-2 p-3 text-sm"
        >
          <CloudOff size={16} aria-hidden="true" />
          {state.connection === 'reconnecting'
            ? 'Reconnecting… actions are off until the connection is back.'
            : state.connection === 'closed'
              ? 'Disconnected.'
              : 'Connecting…'}
        </p>
      )}

      <div className="mb-4 grid gap-2" data-testid="notices">
        {state.notices.map((notice) => (
          <div
            key={notice.id}
            role={notice.kind === 'error' ? 'alert' : 'status'}
            className="flex items-start gap-2 rounded-xl border border-border bg-surface p-3 text-sm shadow-sm"
          >
            {notice.kind === 'error' ? (
              <AlertCircle
                size={16}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-[var(--red-fg)]"
              />
            ) : (
              <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
            )}
            <span className="min-w-0 flex-1 break-words">{notice.text}</span>
            <button
              type="button"
              onClick={() => client.dismissNotice(notice.id)}
              aria-label="Dismiss message"
              className="rounded p-0.5 text-muted hover:text-fg"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>

      <div className="grid gap-8 lg:grid-cols-[17rem_minmax(0,1fr)_19rem] lg:items-start">
        <ReviewQueue
          tickets={tickets}
          selectedId={activeId}
          presence={state.presence}
          youId={youId}
          onSelect={select}
        />
        <section aria-label="Selected ticket" className="min-w-0">
          {ticket ? (
            <TicketPanel
              key={`${ticket.id}:${resets}`}
              ticket={ticket}
              connected={connected}
              lastChange={state.lastChange[ticket.id]}
              onSave={(draft, baseVersion) => client.edit(ticket.id, draft, baseVersion)}
              onApprove={() => client.approve(ticket.id)}
              onReject={() => client.reject(ticket.id)}
              onEditingChange={setEditing}
            />
          ) : (
            <p className="text-sm text-muted">
              {connected ? 'Select a ticket from the queue.' : 'Waiting for the queue…'}
            </p>
          )}
        </section>
        <div className="flex min-w-0 flex-col gap-8">
          <PresenceBar presence={state.presence} youId={youId} titles={titles} />
          <AuditPanel events={state.audit} />
        </div>
      </div>

      <ConflictDialog
        conflict={state.conflict}
        onTakeTheirs={() => {
          client.resolveConflict('theirs');
          setResets((n) => n + 1);
        }}
        onKeepMine={() => client.resolveConflict('mine')}
      />
    </div>
  );
}
