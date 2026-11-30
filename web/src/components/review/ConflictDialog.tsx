import { TriangleAlert } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { Conflict } from '@/lib/review/store';
import { Button } from '../ui/Button';
import { STATUS_META } from './status';

interface ConflictDialogProps {
  conflict: Conflict | null;
  onTakeTheirs: () => void;
  onKeepMine: () => void;
}

/**
 * Shown when the server refused a change because someone else got there first (AC-W14). It is a
 * native modal `<dialog>`, so focus is trapped inside while it is open and goes back to where it
 * was when it closes. Escape does not dismiss it: the reviewer has to choose.
 */
export function ConflictDialog({ conflict, onTakeTheirs, onKeepMine }: ConflictDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (conflict && !dialog.open) dialog.showModal();
    if (!conflict && dialog.open) dialog.close();
  }, [conflict]);

  const by = conflict?.by ?? 'Someone else';
  const isEdit = conflict?.action === 'edit' && conflict.mine !== undefined;

  return (
    <dialog
      ref={ref}
      aria-labelledby="conflict-title"
      aria-describedby="conflict-description"
      data-testid="conflict-dialog"
      onCancel={(e) => e.preventDefault()}
      className="m-auto w-[min(42rem,calc(100vw-2rem))] rounded-2xl border border-border bg-surface p-0 text-fg shadow-md backdrop:bg-black/50"
    >
      {conflict && (
        <div className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[var(--amber-bg)] text-[var(--amber-fg)]">
              <TriangleAlert size={18} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id="conflict-title" className="text-base font-semibold">
                {by} changed this ticket
              </h2>
              <p id="conflict-description" className="mt-1 text-sm text-muted">
                {isEdit
                  ? 'Your edit was not saved because the draft changed after you opened it. Take their version, or keep your text and save it on top of theirs.'
                  : conflict.action === 'edit'
                    ? 'Your edit was not saved because the ticket changed.'
                    : `Your decision to ${conflict.action} was not applied because the ticket changed after you opened it. Review the current version, then decide again.`}
              </p>
              <p className="mt-1 text-sm text-muted">
                {conflict.theirs.subject} · now{' '}
                {STATUS_META[conflict.theirs.status].label.toLowerCase()}, version{' '}
                {conflict.theirs.version}
              </p>
            </div>
          </div>
          <div className={isEdit ? 'mt-4 grid gap-3 sm:grid-cols-2' : 'mt-4'}>
            <div>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">
                Their version
              </h3>
              <p
                data-testid="conflict-theirs"
                className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-surface-2 p-3 text-sm leading-6"
              >
                {conflict.theirs.draft}
              </p>
            </div>
            {isEdit && (
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">
                  Your text
                </h3>
                <p
                  data-testid="conflict-mine"
                  className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-surface-2 p-3 text-sm leading-6"
                >
                  {conflict.mine}
                </p>
              </div>
            )}
          </div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            {isEdit ? (
              <>
                <Button variant="secondary" onClick={onKeepMine} data-testid="conflict-keep-mine">
                  Keep my text
                </Button>
                <Button onClick={onTakeTheirs} data-testid="conflict-take-theirs" autoFocus>
                  Take their version
                </Button>
              </>
            ) : (
              <Button onClick={onTakeTheirs} data-testid="conflict-take-theirs" autoFocus>
                Review their version
              </Button>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
