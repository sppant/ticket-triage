'use client';

import { Check, Undo2, UserRoundPen, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DRAFT_MAX } from '@/lib/review/protocol';
import type { DisplayTicket } from '@/lib/review/store';
import { CATEGORY_META, PRIORITY_META } from '../ResultCard';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Textarea } from '../ui/Textarea';
import { StatusBadge } from './status';
import { StreamedReply } from './StreamedReply';

interface TicketPanelProps {
  ticket: DisplayTicket;
  connected: boolean;
  /** Last change by someone else, from the audit stream. */
  lastChange?: { reviewer: string };
  onSave: (draft: string, baseVersion: number) => void;
  onApprove: () => void;
  onReject: () => void;
  /** Tells others whether this reviewer has unsaved changes in this ticket. */
  onEditingChange?: (editing: boolean) => void;
}

/**
 * The selected ticket and its draft (middle column). The text box holds the reviewer's own text
 * and `base` remembers which server version it was written against. If someone else saves in the
 * meantime the text is kept and a notice appears; the conflict itself is found by the server when
 * the reviewer saves (AC-C1), not guessed here.
 */
export function TicketPanel({
  ticket,
  connected,
  lastChange,
  onSave,
  onApprove,
  onReject,
  onEditingChange,
}: TicketPanelProps) {
  const [text, setText] = useState(ticket.draft);
  const [base, setBase] = useState({ version: ticket.version, draft: ticket.draft });
  const editor = useRef<HTMLTextAreaElement>(null);

  // Follow the server while there is nothing of mine to protect. Never while an action is pending:
  // the shown ticket is then a guess, and a refusal would otherwise wipe the reviewer's text.
  // (State is adjusted while rendering, the pattern React recommends over an effect for this.)
  const followsServer = text === ticket.draft || text === base.draft;
  const stale =
    text !== ticket.draft || base.version !== ticket.version || base.draft !== ticket.draft;
  if (!ticket.pending && followsServer && stale) {
    setText(ticket.draft);
    setBase({ version: ticket.version, draft: ticket.draft });
  }

  const dirty = text !== base.draft;
  const decided = ticket.status !== 'pending';
  const locked = decided || ticket.pending || !connected;
  const changedByOther = dirty && ticket.version !== base.version && !ticket.pending;

  useEffect(() => {
    onEditingChange?.(dirty);
  }, [dirty, onEditingChange]);

  const category = CATEGORY_META[ticket.category];
  const priority = PRIORITY_META[ticket.priority];

  return (
    <Card className="overflow-hidden" data-testid="ticket-panel">
      <div className="border-b border-border p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={ticket.status} />
          <Badge tone={category.tone} icon={category.icon}>
            {category.label}
          </Badge>
          <Badge tone={priority.tone} icon={priority.icon}>
            {priority.label}
          </Badge>
          <span className="ml-auto text-xs tabular-nums text-muted" data-testid="ticket-version">
            {ticket.id} · version {ticket.version}
          </span>
        </div>
        <h2 className="mt-3 text-lg font-semibold tracking-tight" data-testid="ticket-subject">
          {ticket.subject}
        </h2>
        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-muted">
          {ticket.body}
        </p>
      </div>

      <div className="grid gap-4 p-5 sm:p-6">
        {!decided && (
          <StreamedReply
            ticket={ticket}
            disabled={!connected}
            onUse={(next) => {
              setText(next);
              editor.current?.focus();
            }}
          />
        )}

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label htmlFor="draft-editor" className="text-sm font-semibold">
              Draft reply
            </label>
            <span className="text-xs tabular-nums text-muted">
              {text.length} / {DRAFT_MAX}
            </span>
          </div>
          <Textarea
            id="draft-editor"
            ref={editor}
            value={text}
            maxLength={DRAFT_MAX}
            readOnly={decided}
            onChange={(e) => setText(e.target.value)}
            data-testid="draft-editor"
            aria-describedby="draft-help"
            className="min-h-44"
          />
          <p id="draft-help" className="mt-1 text-xs text-muted">
            {decided
              ? `This ticket is ${ticket.status}. Decisions are final.`
              : 'Saving shares your edit with everyone at once. Approve and reject are final.'}
          </p>
        </div>

        {changedByOther && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-xl border border-[var(--amber-fg)]/40 bg-[var(--amber-bg)] p-3 text-sm text-[var(--amber-fg)]"
            data-testid="remote-change"
          >
            <UserRoundPen size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              {lastChange?.reviewer ?? 'Someone else'} saved a change to this ticket while you were
              editing. Your text is kept. If you save, you will be asked which version to keep.
            </span>
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => onSave(text, base.version)}
            disabled={locked || !dirty || text.trim().length === 0}
            data-testid="save-edit"
          >
            Save edit
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setText(ticket.draft);
              setBase({ version: ticket.version, draft: ticket.draft });
            }}
            disabled={!dirty || ticket.pending}
            data-testid="discard-edit"
          >
            <Undo2 size={15} aria-hidden="true" />
            Discard changes
          </Button>
          <span className="mx-1 hidden h-6 w-px bg-border sm:block" aria-hidden="true" />
          <Button
            variant="secondary"
            onClick={onApprove}
            disabled={locked || dirty}
            data-testid="approve"
            title={dirty ? 'Save or discard your edit first' : undefined}
          >
            <Check size={15} aria-hidden="true" />
            Approve
          </Button>
          <Button
            variant="secondary"
            onClick={onReject}
            disabled={locked || dirty}
            data-testid="reject"
            title={dirty ? 'Save or discard your edit first' : undefined}
          >
            <X size={15} aria-hidden="true" />
            Reject
          </Button>
          {!connected && !decided && (
            <span className="text-xs text-muted">Actions are off while offline.</span>
          )}
        </div>
      </div>
    </Card>
  );
}
