import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createAuditClient, type AuditSource } from './audit-client';
import { createKnowledgeBase } from '../src/retrieval/retrieval.module';
import type { KnowledgeBase } from '../src/retrieval/retriever';

/**
 * Read-only MCP server (AC-M4): it never writes files. It uses the same retrieval as the API:
 * embeddings from the local Ollama model when available, keyword search otherwise.
 *
 * stdout is the protocol channel. Never write to stdout from this package; diagnostics go to
 * stderr.
 */
export function createServer(kb: KnowledgeBase, audit?: AuditSource): McpServer {
  const server = new McpServer({ name: 'ticket-triage', version: '0.2.0' });

  server.registerTool(
    'search_knowledge_base',
    {
      title: 'Search the knowledge base',
      description:
        'Searches the help-center articles. Returns up to 3 articles (id, title, text) ranked by ' +
        'relevance, and the retrieval mode used ("embedding" or "keyword").',
      inputSchema: { query: z.string().describe('What to look for, in plain words') },
      annotations: { readOnlyHint: true },
    },
    async ({ query }) => {
      if (!query.trim()) {
        return {
          isError: true,
          content: [{ type: 'text' as const, text: 'query must not be empty' }],
        };
      }
      const { articles, mode } = await kb.retrieve(query);
      const body = { retrieval: mode, results: articles };
      return { content: [{ type: 'text' as const, text: JSON.stringify(body, null, 2) }] };
    },
  );

  server.registerTool(
    'list_audit_events',
    {
      title: 'List audit events',
      description:
        'Lists the human decisions recorded by the live review desk (edit, approve, reject), newest first, ' +
        'each with reviewer, ticket, time and the text before and after. Reads the running API; read-only.',
      inputSchema: {
        ticket_id: z.string().min(1).max(64).optional().describe('Only events of this ticket'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe('Most events to return (default 200)'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ ticket_id, limit }) => {
      if (!audit) {
        return {
          isError: true,
          content: [{ type: 'text' as const, text: 'The audit log source is not configured.' }],
        };
      }
      try {
        const events = await audit.list({ ticketId: ticket_id, limit });
        return { content: [{ type: 'text' as const, text: JSON.stringify({ events }, null, 2) }] };
      } catch (err) {
        const text = err instanceof Error ? err.message : 'The audit log could not be read.';
        return { isError: true, content: [{ type: 'text' as const, text }] };
      }
    },
  );

  return server;
}

async function main(): Promise<void> {
  const kb = createKnowledgeBase(process.env);
  const ready = await kb.init();
  const audit = createAuditClient(process.env.TRIAGE_API_URL ?? 'http://localhost:3001');
  await createServer(kb, audit).connect(new StdioServerTransport());
  process.stderr.write(
    `ticket-triage MCP server ready (${kb.articles.length} articles, ${ready ? 'embedding' : 'keyword'} retrieval)\n`,
  );
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`ticket-triage MCP server failed: ${String(err)}\n`);
    process.exit(1);
  });
}
