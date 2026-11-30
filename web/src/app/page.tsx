import { SiteHeader } from '@/components/SiteHeader';
import { TriageApp } from '@/components/TriageApp';

export default function Page() {
  return (
    <>
      <SiteHeader current="/" />
      <main className="mx-auto max-w-6xl px-4 pb-16 pt-10 sm:px-6">
        <div className="mb-8 max-w-2xl">
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Triage a support ticket
          </h1>
          <p className="mt-2 text-base text-muted">
            Get a category, a priority and a draft reply. Tickets containing personal data are
            handled by the local model.
          </p>
        </div>
        <TriageApp />
      </main>
    </>
  );
}
