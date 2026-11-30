# Acceptance criteria

Every criterion is testable. Tests reference criteria by ID (for example `AC-R2`) in their names or comments.

Vocabulary: **PII** = personal data as defined in AC-P*. **Local** = Ollama provider. **Hosted** = Anthropic provider.

## API — `POST /triage` (F1, F6)

- **AC-A1** Given a valid body `{subject, body}` and the fake provider, the response is `200` with exactly the fields `category`, `priority`, `draft_reply`, `model`, `latency_ms`, `provider`, `route_reason`, `sources`, `retrieval`.
- **AC-A2** `category` is one of `billing|bug|feature_request|account|other`; `priority` is one of `low|medium|high`; `draft_reply` is a non-empty string; `latency_ms` is a non-negative number.
- **AC-A3** A missing, non-string or empty `subject` or `body` returns `400`. `subject` longer than 200 characters or `body` longer than 5000 characters returns `400`.
- **AC-A4** `GET /docs` returns an HTML page and `GET /docs-json` returns an OpenAPI 3 document that describes `POST /triage`.

## PII detector (F2)

- **AC-P1** `detectPii(text)` returns `{ hasPii: boolean, kinds: Array<'email'|'phone'|'card'> }`.
- **AC-P2** Email: `jane.doe@example.com` is detected; `see docs at example.com` is not.
- **AC-P3** Phone: `+30 694 123 4567`, `(555) 123-4567` and `555-123-4567` are detected; `order #48213` and `version 3.2.1` are not.
- **AC-P4** Card-like: `4111 1111 1111 1111` and `4111-1111-1111-1111` (13–19 digits, optionally separated by single spaces or hyphens) are detected; a 6-digit number is not.
- **AC-P5** Subject and body are both scanned; `kinds` has no duplicates.

## Router (F3, F4)

- **AC-R1** A ticket with PII is routed to Local, whether or not an Anthropic key is configured. `route_reason` is `local model: ticket contains personal data`.
- **AC-R2** A ticket without PII and with an Anthropic key configured is routed to Hosted.
- **AC-R3** A ticket without PII and without an Anthropic key is routed to Local.
- **AC-R4** With `TRIAGE_PROVIDER=fake`, every ticket is routed to the fake provider and the other providers are never called.
- **AC-R5** A PII ticket is never sent to Hosted, even when Local fails (the request fails with `502`, see AC-V3).
- **AC-R6** `model` in the response is the model identifier that actually answered; `provider` is `ollama`, `anthropic` or `fake`.
- **AC-R7** The fake provider is deterministic: the same ticket always yields the same output, and it needs no network.

## Output validation (F5)

- **AC-V1** Model output that is not valid JSON, has an unknown category or priority, or lacks `draft_reply` is rejected by a Zod schema.
- **AC-V2** On invalid output the provider is called exactly once more. If the second output is valid, the request succeeds.
- **AC-V3** If the second output is also invalid, or the provider throws, the response is `502` with a JSON error body that has a `message` and does not contain ticket text.
- **AC-V4** Output wrapped in a Markdown code fence is accepted if the JSON inside is valid.

## Evaluation (F8, F9)

- **AC-E1** `eval/dataset.jsonl` has exactly 40 lines; each is JSON with `id`, `subject`, `body`, `category`, `priority`, `article` (the id of the expected knowledge-base article, which must exist in `kb/`); all five categories and all three priorities appear; at least 4 tickets contain PII according to `detectPii`.
- **AC-E2** Dataset tickets are synthetic: all email addresses use `example.com`/`example.org`, phone numbers use fictional ranges, and card numbers are well-known test numbers.
- **AC-E3** Accuracy is `correct / total` per field, computed separately for category and priority.
- **AC-E4** Cost per 1,000 tickets is `(avg input tokens × input price + avg output tokens × output price) × 1000 / 1e6`; local providers cost 0. Prices come from named constants.
- **AC-E5** `npm run eval` runs every available provider (Ollama if reachable, Anthropic if a key is set), prints a table, and writes `eval/results.md`. A provider that is unavailable is reported as skipped with a reason and never given numbers.
- **AC-E7** Top-3 hit rate is `tickets whose expected article is among the 3 retrieved ÷ total tickets`. It is computed for each retrieval mode that is available (embedding if the embedding model is reachable, keyword always), reported in `eval/results.md` with the mode name, and a mode that cannot run is reported as skipped.
- **AC-E8** Provider runs in the eval use the same retrieval as the API, so their accuracy figures include the retrieved context.
- **AC-E6** A ticket that fails validation (502-equivalent) counts as incorrect for both fields and is counted in an `errors` column.

## MCP server (F10)

- **AC-M1** The server speaks MCP over stdio and lists exactly two tools, both read-only (`readOnlyHint`): `search_knowledge_base` with a `query` string parameter, and `list_audit_events` (see AC-T6).
- **AC-M2** The tool uses the same retrieval as the API and returns at most 3 articles ranked by relevance, each with `id`, `title` and `text`, plus the `retrieval` mode used (`embedding` or `keyword`).
- **AC-M3** A query with no relevant article returns an empty list, not an error (keyword mode); an empty query returns an error result.
- **AC-M4** The server is read-only: it never writes files. Its only network access is the local Ollama embedding endpoint (if that is unreachable it falls back to keyword search) and one HTTP `GET` to the API's `/audit` made by `mcp/audit-client.ts`, which sends no body and no method other than GET. No other file in `mcp/` uses the network.

## Retrieval (F17-F20)

- **AC-K1** `kb/` contains 15 to 20 Markdown articles; each starts with a `# Title` line; the text is synthetic (no real names, companies or data).
- **AC-K2** `cosineSimilarity(a, b)` returns 1 for identical non-zero vectors, 0 for orthogonal vectors, -1 for opposite vectors, 0 when either vector is all zeros (never `NaN`), and throws when the lengths differ.
- **AC-K3** With an embedder, retrieval returns the 3 articles whose vectors have the highest cosine similarity to the query vector, best first, and reports `retrieval: "embedding"`. Tested with precomputed fixture vectors, no model.
- **AC-K4** At startup the service embeds every article with the configured Ollama embedding model (`EMBEDDING_MODEL`, default `nomic-embed-text`) and keeps the vectors in memory.
- **AC-K5** If the embedding model is unavailable (index not built, or the query cannot be embedded), retrieval uses keyword search and reports `retrieval: "keyword"`, and the request still succeeds. Keyword search scores an article by the number of distinct query words found as whole words in its title and text (lowercased; one-letter words and common stop-words ignored); it returns at most 3 articles with a score above 0, ties broken by article order. If the index was not built at startup, a later request tries to build it again.
- **AC-K6** The title and text of the retrieved articles are included in the prompt sent to the model, before the ticket.
- **AC-K7** The response has `sources` (titles of the retrieved articles, best first, at most 3) and `retrieval` (`"embedding"` or `"keyword"`). When the fake provider is selected, retrieval uses keyword search.
- **AC-K8** Ticket text is embedded only by the local model, never sent to a hosted service for retrieval, and is not logged.

## Streaming reply (F22-F24)

- **AC-S1** `POST /triage/stream` with a valid `{subject, body}` answers `200` with `content-type: text/event-stream` and these events in order: one `meta` (`provider`, `model`, `route_reason`, `sources`, `retrieval`), one or more `token` (`text`), then one `done` (`text` = all tokens joined, `latency_ms`, `first_token_ms`). An invalid body returns `400` JSON, not a stream.
- **AC-S2** With the fake provider the tokens are deterministic: the same ticket gives the same list of tokens, and they join to the same reply text every time.
- **AC-S3** The router decides the provider as for `POST /triage` (AC-R1..R5): a ticket with personal data is never streamed from the hosted model.
- **AC-S4** If the provider fails before or during the stream, the stream ends with one `error` event (`message`, no ticket text) and no `done`.
- **AC-S5** If the client closes the connection, the provider's stream is aborted and no more tokens are produced.
- **AC-S6** The Ollama provider streams with `stream: true`, reads newline-delimited JSON, yields each non-empty `message.content`, handles a JSON line split across network chunks, and aborts the request on abort. The Anthropic provider yields `text_delta` events. Both are tested with mocks only.
- **AC-S7** `POST /triage` is unchanged (AC-A1..A4 still hold).
- **AC-S8** The UI shows the reply growing as tokens arrive, a Stop button that aborts the request and keeps the text received so far, an error message when an `error` event arrives, and a "connection lost" message when the stream ends without `done`.

## Review queue and collaboration (F25-F29, F34)

Messages are JSON text frames on `ws://<api>/review/ws`, each an object with a `type`. Client to server: `join {name}`, `view {ticketId|null, editing}`, `edit {requestId, ticketId, baseVersion, draft}`, `approve {requestId, ticketId, baseVersion}`, `reject {requestId, ticketId, baseVersion}`. Server to client: `snapshot {you, tickets, presence, audit}`, `presence {presence}`, `ticket {ticket}`, `audit {event}`, `ack {requestId, ok, ticket | code, message, current}`, `error {code, message}`.

- **AC-D1** `GET /review/tickets` returns the queue: each ticket has `id`, `subject`, `body`, `category`, `priority`, `draft`, `status` (`pending|approved|rejected`), `version` (integer, starts at 1), `updatedAt`. It is seeded with the four example tickets of the web UI, all `pending`, version 1.
- **AC-D2** Tickets and audit events are stored behind `ReviewRepository` and `AuditRepository` interfaces with in-memory implementations; the services depend only on the interfaces.
- **AC-D3** The first message of a connection must be a valid `join`; the name is trimmed, 1-40 characters, no control characters. Until then every other message gets `error {code: "not_joined"}`. After `join` the client receives a `snapshot` (all tickets, the presence list and the 50 newest audit events), and everyone else a `presence` update.
- **AC-D4** `view` updates the sender's presence entry (`ticketId`, `editing`). Presence lists one entry per connection: `{id, name, ticketId, editing}`. Closing a connection removes its entry and broadcasts `presence`.
- **AC-D5** `edit` with `baseVersion` equal to the ticket's version on a `pending` ticket replaces the draft, increments `version`, sets `updatedAt`, answers the sender `ack ok` with the new ticket, and broadcasts `ticket` to every joined client.
- **AC-C1** `edit`, `approve` or `reject` with a `baseVersion` different from the current version is refused: `ack {ok: false, code: "conflict", current: <ticket>}`; nothing changes, nothing is broadcast, nothing is audited.
- **AC-C2** `approve` and `reject` on a `pending` ticket with the right version set the status, increment `version`, ack and broadcast as in AC-D5. On an `approved` or `rejected` ticket, `edit`, `approve` and `reject` are refused with `code: "locked"`.
- **AC-C3** An unknown `ticketId` is refused with `code: "not_found"`.
- **AC-C4** Two requests for the same ticket and version are applied one after the other: exactly one succeeds and the other gets `conflict`.
- **AC-C5** An `edit` whose draft equals the current draft changes nothing and acks `ok` with the unchanged ticket (no version change, no audit event).
- **AC-X1** A frame that is not valid JSON, is not an object, has an unknown `type`, or whose fields fail validation (draft longer than 5,000 characters or empty after trim, non-integer version, missing id, name outside 1-40 characters) is answered with `error {code: "invalid_message"}`; the connection stays open and no state changes. A frame larger than 16 KiB closes the connection (ws `maxPayload`).
- **AC-X2** Names and drafts are rendered as text, never as HTML, in the UI. Control characters are stripped from names on the server.
- **AC-W10** The `/review` page asks for a display name on first visit (stored in the browser, with a visible note that it is not a sign-in). A name is required; the page is unusable until it is given.
- **AC-W11** The page shows a queue (left), the selected ticket and its draft (middle), and presence and audit (side). Each queue row shows the subject and a status badge with an icon and text.
- **AC-W12** Presence bar: lists who is online and which ticket each is viewing; a change is announced in a polite live region.
- **AC-W13** Approve, Save edit and Reject update the screen immediately (optimistic) and are confirmed by the server's `ack`. If the ack is a refusal, the screen returns to the state before the action and says why.
- **AC-W14** On `conflict` the screen shows a dialog that names the other change, shows their version and the reviewer's own text, and offers "Take their version" (discard own text) and "Keep my text" (re-save own text against the current version). The dialog is keyboard-operable and returns focus when closed.
- **AC-W15** The optimistic-update logic is in a store that is tested without a browser: apply, confirm, rollback on refusal, rollback on timeout, remote update arriving while an action is pending, reconnect.
- **AC-W16** The whole review flow (queue, edit, save, approve, reject, resolve conflict, stop stream) works with the keyboard only, with visible focus.
- **AC-W17** If the socket drops, the page shows "Reconnecting" and retries with backoff; actions are disabled until the connection is back; a fresh `snapshot` replaces local state.

## Audit log (F30, F31)

- **AC-T1** Every successful `edit`, `approve` and `reject` appends one event `{id, at, reviewer, ticketId, subject, action, before, after}`. For `edit`, `before` and `after` are the draft texts; for `approve` and `reject` they are the statuses. The reviewer is the name given at `join` on that connection, not a field of the message.
- **AC-T2** Refused or no-op requests (conflict, locked, not found, invalid, unchanged draft) append nothing.
- **AC-T3** `GET /audit` returns `{events: [...]}`, newest first, at most 200 by default; `?ticketId=` filters; `?limit=` (1-500) caps. A bad `limit` returns `400`.
- **AC-T4** Each event is also broadcast as `audit` to joined clients, and the UI audit panel shows it (reviewer, action, ticket, time, and before/after for edits).
- **AC-T5** The in-memory audit log keeps the most recent 1,000 events.
- **AC-T6** The MCP tool `list_audit_events` takes optional `ticket_id` and `limit`, calls `GET /audit`, returns the events as JSON, is annotated `readOnlyHint`, and returns an error result (not a crash) if the API is unreachable.

## Observability of the live review desk (F33)

- **AC-O5** `POST /triage/stream` produces a span `triage.stream` with `llm.provider`, `llm.model`, `stream.first_token_ms`, `stream.tokens` and `stream.outcome` (`done|error|aborted`).
- **AC-O6** Each handled socket message produces `review.socket.message` with `ws.message_type` and `ws.outcome` (`ok|invalid|refused`), and each edit, approve or reject produces `review.action` with `review.action`, `review.outcome` (`ok|conflict|locked|not_found|unchanged`) and `review.ticket_id`.
- **AC-O7** No span attribute or log line contains a draft, a ticket subject or body, or a reviewer name (sentinel test).

## Observability (F11, F12)

- **AC-O1** A triage request produces a span named `triage.request` with a child span `model.call`.
- **AC-O2** `model.call` has attributes `llm.provider`, `llm.model`, `llm.latency_ms`, and `llm.input_tokens` / `llm.output_tokens` when the provider reports them.
- **AC-O3** Spans are exported to the console by default and to OTLP/HTTP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.
- **AC-O4** Logs are JSON, one object per line. No log line and no span attribute contains the subject, the body or the draft reply of a ticket (tested with a sentinel string).

## Web UI (F13, F14, F15)

- **AC-W1** The page has a form with labelled `Subject` and `Body` fields and at least three one-click example tickets, one of which contains personal data.
- **AC-W2** Submitting calls `POST {NEXT_PUBLIC_API_URL}/triage` and renders a result card with category badge, priority badge, draft reply, model name, route reason, latency, and the list of source article titles with the retrieval mode.
- **AC-W3** The draft reply has a copy button that copies its text to the clipboard.
- **AC-W4** Before the first submission the result area shows an empty state; while waiting it shows a loading state; on an API error it shows an error message with the form content preserved.
- **AC-W5** The last five results are listed in a history section, held in memory only (a reload clears it).
- **AC-W6** Light and dark themes work, following the system setting with a manual toggle. Animations are disabled under `prefers-reduced-motion`.
- **AC-W7** All interactive elements are reachable and operable by keyboard and show a visible focus state. The layout has no horizontal scroll at 360 px width.
- **AC-W8** Badge, Card, Button and Input components each have a Storybook story.
- **AC-W9** A Playwright test submits an example ticket against the API running with the fake provider and asserts the result card renders.
- **AC-W18** Components of the review desk (queue, ticket panel, presence bar, conflict dialog, audit panel, streamed reply) each have Storybook stories in light and dark, and an automated axe check of those stories passes.

## Repository (F16)

- **AC-Q1** `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` pass from a clean checkout; the web app also lints, type-checks and builds.
- **AC-Q2** No test needs network access, an API key or a running model.
- **AC-Q3** CI runs install, lint, typecheck, test and the web build on push and pull request.
- **AC-Q4** `.env.example` lists every environment variable the code reads; `.env` is gitignored.
- **AC-Q5** The repository contains no Dockerfile or compose file.
- **AC-Q6** CI also runs the web unit tests and the Playwright tests (two browser contexts for the review desk, axe checks of `/review` and of the new stories in light and dark).
- **AC-Q7** The Playwright tests prove, with two browser contexts: presence appears in both windows, a saved edit shows in the other window without a reload, a conflict is shown and both ways of resolving it work, and the streamed reply renders progressively (more than one intermediate text is observed).
