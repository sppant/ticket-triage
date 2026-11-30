import type { AuditEvent, ReviewTicket } from './review.types';
import { SEED_TICKETS } from './review.seed';

export const REVIEW_REPOSITORY = Symbol('REVIEW_REPOSITORY');
export const AUDIT_REPOSITORY = Symbol('AUDIT_REPOSITORY');

/**
 * Where review tickets live (AC-D2). The only implementation is in memory; a database could replace
 * it. `save` is a compare-and-set on `version`, which is what a database would need too.
 */
export interface ReviewRepository {
  list(): Promise<ReviewTicket[]>;
  get(id: string): Promise<ReviewTicket | undefined>;
  /** Stores `next` only if the stored version is `expectedVersion`; returns whether it did. */
  save(next: ReviewTicket, expectedVersion: number): Promise<boolean>;
}

export interface AuditQuery {
  ticketId?: string;
  limit: number;
}

export interface AuditRepository {
  append(event: AuditEvent): Promise<void>;
  /** Newest first. */
  list(query: AuditQuery): Promise<AuditEvent[]>;
}

export class InMemoryReviewRepository implements ReviewRepository {
  private readonly tickets = new Map<string, ReviewTicket>();

  constructor(seed: readonly ReviewTicket[] = SEED_TICKETS) {
    for (const t of seed) this.tickets.set(t.id, { ...t });
  }

  list(): Promise<ReviewTicket[]> {
    return Promise.resolve([...this.tickets.values()].map((t) => ({ ...t })));
  }

  get(id: string): Promise<ReviewTicket | undefined> {
    const t = this.tickets.get(id);
    return Promise.resolve(t && { ...t });
  }

  save(next: ReviewTicket, expectedVersion: number): Promise<boolean> {
    const current = this.tickets.get(next.id);
    if (!current || current.version !== expectedVersion) return Promise.resolve(false);
    this.tickets.set(next.id, { ...next });
    return Promise.resolve(true);
  }
}

export const AUDIT_CAPACITY = 1000;

export class InMemoryAuditRepository implements AuditRepository {
  private events: AuditEvent[] = [];

  constructor(private readonly capacity = AUDIT_CAPACITY) {}

  append(event: AuditEvent): Promise<void> {
    this.events.push(event);
    if (this.events.length > this.capacity) this.events = this.events.slice(-this.capacity);
    return Promise.resolve();
  }

  list({ ticketId, limit }: AuditQuery): Promise<AuditEvent[]> {
    const matching = ticketId ? this.events.filter((e) => e.ticketId === ticketId) : this.events;
    return Promise.resolve(matching.slice(-limit).reverse());
  }
}
