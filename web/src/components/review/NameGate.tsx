'use client';

import { UserRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { NAME_MAX } from '@/lib/review/protocol';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Input } from '../ui/Input';

/** First-visit prompt for a display name (AC-W10). It says plainly that this is not a sign-in. */
export function NameGate({ onSubmit }: { onSubmit: (name: string) => void }) {
  const [name, setName] = useState('');
  const clean = name.trim();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (clean) onSubmit(clean);
  }

  return (
    <Card className="mx-auto max-w-md p-6">
      <form onSubmit={submit} className="grid gap-4" data-testid="name-gate">
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-text">
            <UserRound size={18} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-semibold">Choose a display name</h2>
            <p className="mt-1 text-sm text-muted">
              Other reviewers see this name next to your edits and decisions.
            </p>
          </div>
        </div>
        <div>
          <label htmlFor="reviewer-name" className="mb-1.5 block text-sm font-semibold">
            Display name
          </label>
          <Input
            id="reviewer-name"
            value={name}
            maxLength={NAME_MAX}
            onChange={(e) => setName(e.target.value)}
            autoComplete="nickname"
            autoFocus
            required
            aria-describedby="name-note"
          />
          <p id="name-note" className="mt-1.5 text-xs text-muted">
            This is not a sign-in. Nothing checks who you are, and anyone can choose any name. It is
            saved in this browser only.
          </p>
        </div>
        <Button type="submit" disabled={!clean} data-testid="name-submit">
          Start reviewing
        </Button>
      </form>
    </Card>
  );
}
