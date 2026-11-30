import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { ThemeToggle } from './ThemeToggle';

const LINKS = [
  { href: '/', label: 'Triage' },
  { href: '/review', label: 'Review desk' },
] as const;

export function SiteHeader({
  current,
  wide = false,
}: {
  current: '/' | '/review';
  wide?: boolean;
}) {
  return (
    <header className="border-b border-border/70 backdrop-blur">
      <div
        className={`mx-auto flex items-center justify-between gap-4 px-4 py-3 sm:px-6 ${wide ? 'max-w-7xl' : 'max-w-6xl'}`}
      >
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-lg bg-accent text-accent-fg shadow-sm">
              <Sparkles size={16} aria-hidden="true" />
            </span>
            <span className="text-base font-semibold tracking-tight">Ticket Triage</span>
          </div>
          <nav aria-label="Main">
            <ul className="flex items-center gap-1">
              {LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    aria-current={link.href === current ? 'page' : undefined}
                    className={`rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors ${
                      link.href === current
                        ? 'bg-accent-soft text-accent-text'
                        : 'text-muted hover:bg-surface-2 hover:text-fg'
                    }`}
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <ThemeToggle />
      </div>
    </header>
  );
}
