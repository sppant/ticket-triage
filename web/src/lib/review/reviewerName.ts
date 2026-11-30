// The reviewer's display name, kept in this browser only (AC-W10). It is a label, not an identity.
export const NAME_KEY = 'reviewer-name';

const listeners = new Set<() => void>();
// Used when storage is blocked (private mode): the name then lasts for this page view only.
let fallback: string | null = null;

export function readName(): string | null {
  try {
    return localStorage.getItem(NAME_KEY)?.trim() || null;
  } catch {
    return fallback;
  }
}

export function saveName(name: string | null): void {
  fallback = name;
  try {
    if (name) localStorage.setItem(NAME_KEY, name);
    else localStorage.removeItem(NAME_KEY);
  } catch {
    // keep the in-memory fallback
  }
  listeners.forEach((l) => l());
}

export function subscribeName(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
