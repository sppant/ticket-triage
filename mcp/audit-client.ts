/** One audit event as the API returns it (see `GET /audit`). Kept loose: the tool passes it through. */
export type AuditEventJson = Record<string, unknown>;

export interface AuditQuery {
  ticketId?: string;
  limit?: number;
}

/** Where the MCP server gets audit events from. */
export interface AuditSource {
  list(query: AuditQuery): Promise<AuditEventJson[]>;
}

/**
 * Reads the audit log from the running API with a single HTTP GET (AC-M4, AC-T6). It sends no body
 * and no method other than GET, so the MCP server stays read-only. The audit log lives in the API's
 * memory, which is why this is a network call at all.
 */
export function createAuditClient(baseUrl: string, timeoutMs = 5000): AuditSource {
  const root = baseUrl.replace(/\/+$/, '');
  return {
    async list({ ticketId, limit }) {
      const url = new URL(`${root}/audit`);
      if (ticketId) url.searchParams.set('ticketId', ticketId);
      if (limit !== undefined) url.searchParams.set('limit', String(limit));
      let response: Response;
      try {
        response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      } catch {
        throw new Error(`Could not reach the API at ${root}. Is it running?`);
      }
      if (!response.ok) throw new Error(`The API answered HTTP ${response.status} for /audit.`);
      const body = (await response.json().catch(() => undefined)) as
        { events?: unknown } | undefined;
      if (!body || !Array.isArray(body.events))
        throw new Error('The API returned an unexpected /audit body.');
      return body.events as AuditEventJson[];
    },
  };
}
