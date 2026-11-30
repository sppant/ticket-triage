import type { Metadata } from 'next';
import { ReviewDesk } from '@/components/review/ReviewDesk';
import { SiteHeader } from '@/components/SiteHeader';

export const metadata: Metadata = {
  title: 'Review desk · Ticket Triage',
  description: 'Review AI draft replies together, live.',
};

export default function ReviewPage() {
  return (
    <>
      <SiteHeader current="/review" wide />
      <main className="mx-auto max-w-7xl px-4 pb-16 pt-8 sm:px-6">
        <div className="mb-6 max-w-2xl">
          <h1 className="text-3xl font-semibold tracking-tight">Review desk</h1>
          <p className="mt-2 text-base text-muted">
            Check the AI&apos;s draft replies with another reviewer, live. Edits, decisions and who
            is looking at what show up for everyone at once.
          </p>
        </div>
        <ReviewDesk />
      </main>
    </>
  );
}
