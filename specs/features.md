# Features

Features are derived from the use cases in [use-cases.md](use-cases.md). Acceptance criteria are in [acceptance-criteria.md](acceptance-criteria.md).

| ID  | Feature                                                                               | Derived from   | Delivery unit           |
| --- | ------------------------------------------------------------------------------------- | -------------- | ----------------------- |
| F1  | `POST /triage` endpoint with input validation                                         | UC1            | A (API)                 |
| F2  | PII detector (email, phone, card-like number)                                         | UC2            | A                       |
| F3  | Router (PII → local; else hosted if key set; else local; `fake` override)             | UC2, UC5       | A                       |
| F4  | Providers: Ollama, Anthropic, deterministic Fake                                      | UC1, UC2, UC10 | A                       |
| F5  | Model-output validation with Zod, one retry, then HTTP 502                            | UC3            | A                       |
| F6  | Routing explanation in the response (`provider`, `route_reason`)                      | UC5            | A                       |
| F7  | OpenAPI document served at `/docs`                                                    | UC9            | A                       |
| F8  | Labeled synthetic dataset (40 tickets, with expected article)                         | UC6, UC11      | B (eval)                |
| F9  | Eval runner and report (`npm run eval`, `eval/results.md`)                            | UC6            | B                       |
| F10 | MCP server with read-only `search_knowledge_base` tool (stdio)                        | UC7            | C (MCP + observability) |
| F11 | OpenTelemetry tracing (console or OTLP exporter)                                      | UC8            | C                       |
| F12 | Structured JSON logs that never contain ticket content                                | UC8            | C                       |
| F13 | Single-page web UI: form, examples, result card, history                              | UC4, UC5       | D (web)                 |
| F14 | Reusable UI components with Storybook stories                                         | UC4            | D                       |
| F15 | Browser test of the UI against the fake provider                                      | UC4, UC10      | D                       |
| F16 | Repository quality: lint, types, tests, CI, env docs                                  | UC10           | Base / integration      |
| F17 | Knowledge base: 15-20 synthetic help-center articles in `kb/`                         | UC11           | RAG                     |
| F18 | In-memory embedding index built at startup with a local Ollama model                  | UC11           | RAG                     |
| F19 | Retrieval: cosine top 3, keyword fallback, context passed to the model                | UC11           | RAG                     |
| F20 | `sources` and `retrieval` in the response; sources shown in the UI                    | UC11, UC5      | RAG                     |
| F21 | Retrieval hit rate in the eval                                                        | UC6, UC11      | RAG                     |
| F22 | `POST /triage/stream`: the draft reply streamed over Server-Sent Events               | UC12           | Live review             |
| F23 | Provider streaming: Ollama stream mode, Fake (deterministic), Anthropic               | UC12           | Live review             |
| F24 | Streamed reply in the UI with stop button, error and dropped-link states              | UC12           | Live review             |
| F25 | Review queue: in-memory repository behind an interface, seeded; `GET /review/tickets` | UC13           | Live review             |
| F26 | WebSocket gateway: presence, live saved edits, status changes                         | UC14           | Live review             |
| F27 | Version number per ticket; stale writes are refused with a conflict                   | UC15           | Live review             |
| F28 | Review actions with optimistic updates and rollback (client store)                    | UC13, UC15     | Live review             |
| F29 | Reviewer display name, stored in the browser (not authentication)                     | UC14           | Live review             |
| F30 | Audit log of edit, approve, reject; `GET /audit`; audit panel in the UI               | UC16           | Live review             |
| F31 | MCP tool `list_audit_events` (read-only)                                              | UC17           | Live review             |
| F32 | Review desk page `/review` and its Storybook stories                                  | UC12-UC16      | Live review             |
| F33 | Spans for the stream, the socket events and the review actions                        | UC8            | Live review             |
| F34 | Payload validation, message size limit, escaped output                                | UC14           | Live review             |
| F35 | Two-browser Playwright tests and an a11y check, run in CI                             | UC10, UC14     | Live review             |

## Decisions that refine the original brief

- **F6** — the brief's response shape has no field that says why a model was chosen, but the UI must show it. The response therefore carries two extra fields, `provider` and `route_reason`.
- **F3** — a ticket with personal data never falls back to the hosted model. If the local model is unreachable the request fails with 502.
- **F9** — the fake provider is a test double. It is excluded from eval runs unless `EVAL_INCLUDE_FAKE=1`.
- **F19** — embeddings always come from the local model, including for tickets without personal data, so no ticket text is sent to a hosted service for retrieval. The hosted model receives the ticket and the retrieved articles only when the router chose it.
- **F19** — a retrieval failure never fails a request; it degrades to keyword search and says so in `retrieval`.
- **F10** — the MCP tool `find_similar_tickets` is replaced by `search_knowledge_base`. The server may call the local embedding model (it falls back to keyword search), so it is no longer network-free.
- **F18** — vectors are kept in memory only (18-20 short articles; nothing is written to disk).
- **F22** — the stream is a `POST` (the ticket can be 5,000 characters, too long for a query string), so the browser reads it with `fetch`, not `EventSource`. Events: `meta`, `token`, `done`, `error`. The stream returns the reply text only; category and priority still come from `POST /triage`, which is unchanged.
- **F23** — the streaming prompt asks for the reply as plain text, not JSON, so tokens can be shown as they arrive. It is therefore a different prompt from the one `POST /triage` uses. The router decides the provider exactly as before (personal data stays local).
- **F26** — "live edits" means a saved edit is shown to the other reviewer immediately. Keystrokes are not broadcast. Presence also says whether a reviewer is editing a ticket.
- **F27** — approve, reject and edit all carry the version the reviewer saw. A decided ticket (`approved` or `rejected`) is final: it accepts no further edits or decisions.
- **F25** — storage is in memory; a restart resets the queue and the audit log. A single server instance is assumed: socket state is not shared across processes.
- **F29** — the reviewer name is whatever the person types (1-40 characters). Anyone can use any name; the server records the name given on the connection. It is not authentication.
- **F31** — the audit log lives in the API process, so the MCP server reads it with one HTTP `GET /audit` to the API (`TRIAGE_API_URL`). This is the only network access of the MCP server besides the embedding endpoint, and it never sends anything to the API.
