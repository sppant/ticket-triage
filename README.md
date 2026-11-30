# ticket-triage

[![CI](https://github.com/sppant/ticket-triage/actions/workflows/ci.yml/badge.svg)](https://github.com/sppant/ticket-triage/actions/workflows/ci.yml)

A support-ticket triage service. `POST /triage` takes a ticket and returns a category, a priority and a draft reply grounded in the three most relevant help-center articles (retrieval-augmented generation with a local embedding model and no vector database). A router sends tickets that contain personal data (email, phone, card-like number) to a free local open-weight model via Ollama, and everything else to a hosted Claude model when `ANTHROPIC_API_KEY` is set (otherwise to the local model). Model output is validated with Zod, retried once, then fails with a 502. The repo also has a Next.js UI, an evaluation harness (including retrieval hit rate), OpenTelemetry tracing with structured logs, a read-only MCP server (knowledge-base search and the audit log), and a **live review desk** where two reviewers check the AI's draft replies together in real time. Everything runs on a laptop; nothing is deployed.

|                                          |                                        |
| ---------------------------------------- | -------------------------------------- |
| ![Light mode](docs/screenshot-light.png) | ![Dark mode](docs/screenshot-dark.png) |

_Screenshots are of the running app talking to the local `qwen2.5:1.5b` model, on the "Locked out" example (it contains personal data, so it is routed locally). Sources are the retrieved help-center articles._

## Quick start

Requires Node 22 (`nvm use`) and [Ollama](https://ollama.com/download).

```bash
# 1. local models: a small instruct model and the embedding model for retrieval
ollama pull qwen2.5:1.5b
ollama pull nomic-embed-text

# 2. API on :3001
npm ci
cp .env.example .env        # optional; defaults work with a local Ollama
npm run build && npm start

# 3. web UI on :3000 (second terminal)
npm ci --prefix web
npm run dev --prefix web
```

Set `ANTHROPIC_API_KEY` in `.env` to route non-personal tickets to the hosted model (`ANTHROPIC_MODEL`, default `claude-haiku-5-5`). Set `TRIAGE_PROVIDER=fake` to use the deterministic fake provider with no model at all. Every variable is documented in [`.env.example`](.env.example).

## API

```bash
curl -s localhost:3001/triage -H 'content-type: application/json' -d '{
  "subject": "Charged twice this month",
  "body": "I was billed twice for my subscription. Please refund one payment. Reach me at jane@example.com"
}'
```

```json
{
  "category": "billing",
  "priority": "high",
  "draft_reply": "…",
  "model": "qwen2.5:1.5b",
  "latency_ms": 2824,
  "provider": "ollama",
  "route_reason": "local model: ticket contains personal data",
  "sources": [
    "Duplicate charges and failed payments",
    "Charges you do not recognise",
    "Duplicate email notifications"
  ],
  "retrieval": "embedding"
}
```

`provider` and `route_reason` let the UI show why a model was chosen; `sources` are the titles of the retrieved articles that were given to the model, and `retrieval` is `embedding` or `keyword` (see below). Invalid input returns 400; invalid model output after one retry, or a provider failure, returns 502. OpenAPI: Swagger UI at `/docs`, JSON at `/docs-json`.

Other endpoints (used by the review desk):

| Endpoint                                  | What it does                                                                                                                                                                                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /triage/stream`                     | Same body as `POST /triage`. Streams the draft reply as Server-Sent Events: `meta`, then `token`s, then `done` (or `error`). Closing the connection stops the model. `POST /triage` is unchanged.                                  |
| `GET /review/tickets`                     | The review queue: `{tickets: [{id, subject, body, category, priority, draft, status, version, updatedAt}]}`.                                                                                                                       |
| `GET /audit?ticketId=&limit=`             | Audit log of human decisions, newest first (`limit` 1-500, default 200): `{events: [{id, at, reviewer, ticketId, subject, action, before, after}]}`.                                                                               |
| WebSocket `ws://localhost:3001/review/ws` | Presence, live edits, approve/reject and audit events. JSON frames with a `type`; see [`specs/acceptance-criteria.md`](specs/acceptance-criteria.md) (AC-D, AC-C, AC-X) for the messages. Frames over 16 KiB close the connection. |

```bash
curl -N localhost:3001/triage/stream -H 'content-type: application/json' \
  -d '{"subject":"Charged twice","body":"I was billed twice. Please refund one payment."}'
```

## How the router decides

1. `TRIAGE_PROVIDER=fake` → fake provider (tests, CI, demos).
2. Ticket (subject + body) contains personal data → **local model**, always. If the local model fails the request fails with 502; it is never retried on the hosted model.
3. Otherwise, `ANTHROPIC_API_KEY` set → **hosted model**.
4. Otherwise → **local model**.

Personal data is detected by a small, tested heuristic (`src/pii/pii.ts`): email addresses, phone numbers (`(555) 123-4567`, `555-123-4567`, international `+…` numbers) and card-like numbers (13–19 digits). It favours simplicity: it can miss exotic formats and can flag look-alikes.

```mermaid
flowchart LR
  UI[Web UI<br/>Next.js] -->|POST /triage| API
  Client[API client] -->|POST /triage| API
  subgraph API [NestJS API]
    V[Zod input validation] --> RT[Retrieve top 3 articles<br/>embedding, else keyword]
    RT --> R{Router}
    R -->|personal data| L[Ollama provider]
    R -->|no personal data + key| H[Anthropic provider]
    R -->|no personal data, no key| L
    R -->|TRIAGE_PROVIDER=fake| F[Fake provider]
    L & H & F --> O[Zod output validation<br/>retry once, else 502]
  end
  API -.spans + JSON logs.-> OT[(console / OTLP)]
  Eval[npm run eval] --> O
  KB[(kb/ articles)] --> RT
  MCP[MCP server<br/>search_knowledge_base] --> KB
  Eval --> KB
  Eval --> DS[(eval/dataset.jsonl)]
```

## Retrieval (RAG)

The knowledge base is the 20 short synthetic help-center articles in [`kb/`](kb/) (billing, bugs, account, features and a few general topics; no real data).

- **Startup:** the API embeds every article with a local Ollama embedding model (`EMBEDDING_MODEL`, default `nomic-embed-text`) and keeps the vectors in memory. There is no vector database and nothing is written to disk.
- **Per ticket:** subject and body are embedded by the same local model, the three articles with the highest cosine similarity are retrieved, and their titles and text are put in the prompt before the ticket. The response lists their titles as `sources` with `retrieval: "embedding"`. Ticket text is only ever embedded by the local model, including for tickets without personal data, and is not logged.
- **Fallback:** if the embedding model is unavailable (not pulled, Ollama down, or a request times out) the service uses keyword search instead: a word-overlap score over title and text, whole words only, stop-words ignored. The response then says `retrieval: "keyword"` and the request still succeeds. If the index could not be built at startup, a later request tries again. With `TRIAGE_PROVIDER=fake` retrieval is keyword-only, so tests and CI need no model.
- The same retrieval backs the MCP tool `search_knowledge_base`.

```mermaid
flowchart LR
  T[Ticket] --> E[Embed with Ollama<br/>nomic-embed-text]
  E --> C[Cosine similarity vs.<br/>in-memory article vectors]
  C -->|top 3| P[Prompt context]
  E -. model unavailable .-> K[Keyword search]
  K -->|top 3| P
  P --> M[Router-chosen model]
```

## Evaluation

`npm run eval` runs every available provider over the 40 synthetic tickets in [`eval/dataset.jsonl`](eval/dataset.jsonl) through the same pipeline the API uses (retrieval, prompt, JSON validation, one retry) and writes `eval/results.md`. Each ticket also records the knowledge-base article that should be retrieved, and the eval reports the top-3 retrieval hit rate for each retrieval mode that can run. A provider or mode that is not available (no Ollama model, no embedding model, no API key) is reported as skipped and gets no numbers. The fake provider is excluded unless `EVAL_INCLUDE_FAKE=1`.

Measured on a laptop (macOS 14, Ollama 0.40.18, sequential requests, wall-clock latency including retrieval and any retry). One ticket is 2.5 points, so differences of a few points are noise.

**Triage accuracy**

| Model                                                            | Retrieval      | Category acc. | Priority acc. | Errors | Avg latency | Est. cost / 1,000 tickets |
| ---------------------------------------------------------------- | -------------- | ------------- | ------------- | ------ | ----------- | ------------------------- |
| llama3.2:1b, first prompt                                        | none (pre-RAG) | 52.5%         | 55.0%         | 0      | 1563 ms     | $0 (local)                |
| qwen2.5:1.5b, first prompt                                       | none (pre-RAG) | 92.5%         | 50.0%         | 0      | 1579 ms     | $0 (local)                |
| qwen2.5:1.5b, + priority guide                                   | none (pre-RAG) | 90.0%         | 57.5%         | 0      | 1323 ms     | $0 (local)                |
| qwen2.5:1.5b, current prompt, no articles (`KB_DIR` = empty dir) | none           | 87.5%         | 55.0%         | 0      | 1237 ms     | $0 (local)                |
| **qwen2.5:1.5b, current prompt (shipped)**                       | **embedding**  | **75.0%**     | **57.5%**     | 0      | 2115 ms     | $0 (local)                |
| claude-haiku-5-5                                                 | –              | **not run**   | **not run**   | –      | –           | **not run**               |

**Retrieval** (is the expected article among the 3 retrieved? embedding index built with `nomic-embed-text`)

| Mode      | Top-3 hit rate | Hits  | Avg retrieval latency |
| --------- | -------------- | ----- | --------------------- |
| embedding | 100.0%         | 40/40 | 20 ms                 |
| keyword   | 97.5%          | 39/40 | < 1 ms                |

What these numbers do and do not say:

- **The retrieval hit rates are optimistic.** The articles, the tickets and the expected-article labels were all written by the same author with the dataset in view, so each article mirrors the wording of the tickets it answers. Treat 100% as a check that the pipeline works, not as evidence it would generalise to real tickets; keyword search being almost as good says the test is easy.
- **Retrieval made category accuracy worse for this small model.** With the same prompt, giving `qwen2.5:1.5b` three articles dropped category accuracy from 87.5% to 75.0% (5 tickets) and added about 0.9 s per ticket; priority moved from 55.0% to 57.5%, which is within noise. A first version of the prompt scored 70.0% / 65.0%; I then added "choose category and priority from the ticket alone" and re-ran, which gave the shipped 75.0% / 57.5%. That is two rounds of prompt tuning on the same 40 tickets. I did not try other mitigations (for example classifying in a separate call without articles, or a larger model).
- **Reply quality is not measured.** The eval has no metric for whether draft replies use the articles well; the retrieval hit rate only shows that the right article reached the prompt. In the two replies I read while building this, one used article content (the double-charge reply asked for the last four digits of the card and the charge dates) and one did not (the locked-out reply in the screenshot).
- The "current prompt, no articles" row is reproducible with `KB_DIR=$(mktemp -d) npm run eval`.
- The hosted model was **not evaluated**: no `ANTHROPIC_API_KEY` was available, so there are no accuracy, latency or cost numbers for it and I have not estimated them. The cost column is computed from measured token counts and the prices in `.env.example` once a key is set.

**Which model would I choose?** Locally, `qwen2.5:1.5b` over `llama3.2:1b` (category 87–92% vs 52.5% before retrieval was added, at similar latency). Personal-data tickets can only use the local model by design. For this small model I would not claim retrieval helps the labels: it hurt category accuracy here, so I would treat category and priority as suggestions for a human to confirm, and judge retrieval by reply quality, which I have not measured. Whether the hosted model is worth its cost for non-personal tickets I cannot say, because I did not run it; the next step is `ANTHROPIC_API_KEY=… npm run eval` and a comparison on these same columns.

Reproduce:

```bash
ollama pull qwen2.5:1.5b
ollama pull nomic-embed-text   # without it only keyword retrieval is evaluated
npm ci
npm run eval                                    # local model
ANTHROPIC_API_KEY=sk-ant-... npm run eval       # also the hosted model
OLLAMA_MODEL=llama3.2:1b npm run eval           # another local model (pull it first)
```

## Live review desk

`/review` in the web UI is where people check the AI's draft replies. The queue is on the left (seeded with the four example tickets, each `pending`, `approved` or `rejected`), the selected ticket and its editable draft in the middle, and who is online plus the audit log on the right.

|                                              |                                            |
| -------------------------------------------- | ------------------------------------------ |
| ![Review desk, light](docs/review-light.png) | ![Review desk, dark](docs/review-dark.png) |

_Screenshots: two reviewers, Ada and Grace, with the API on the fake provider (so the streamed text is the fake provider's canned reply, not a model's). Ada has saved an edit and approved the first ticket, and has just streamed a new draft for the fourth; Grace is editing the second._

**Try it with two windows**

```bash
npm run build
TRIAGE_PROVIDER=fake FAKE_STREAM_DELAY_MS=100 npm start   # API on :3001; leave both variables out to use Ollama
npm run dev --prefix web                                  # web on :3000 (second terminal)
```

Open <http://localhost:3000/review> in two browser windows that do not share storage (for example one normal and one private window), enter a different name in each, then:

1. Both windows list each other under **Online**, and the queue shows who is viewing which ticket.
2. Edit the draft in one window and press **Save edit**: the other window shows the new text, version and an audit entry at once, without a reload.
3. Start typing in both windows on the same ticket, save in one, then save in the other. The second save is refused and a dialog offers **Take their version** or **Keep my text**.
4. **Approve** or **Reject** in one window: the status changes in the other immediately, and the ticket is locked.
5. **Write a new draft** streams a reply into the page with a **Stop** button; **Use this draft** copies it into the editor.

**How it behaves**

- **Streaming.** The reply is streamed over SSE from `POST /triage/stream` using the same router as `/triage` (a ticket with personal data is streamed by the local model, never the hosted one). Ollama is read in its streaming mode, the fake provider yields its reply word by word (deterministic, so tests are stable; `FAKE_STREAM_DELAY_MS` adds a pause per word), and the hosted provider reads `text_delta` events. The streaming prompt asks for plain reply text, not the JSON object `/triage` uses, so the streamed reply and the `/triage` reply can differ. The UI handles Stop, an `error` event, HTTP errors and a connection that ends without `done`; in each case the text received so far stays on screen.
- **Versions and conflicts.** Every ticket has a `version`. Edit, approve and reject carry the version the reviewer saw; if it is not the current one the server answers `conflict` with the current ticket and changes nothing (the check is a compare-and-set in the repository, so two simultaneous requests cannot both win). Approved and rejected tickets are final.
- **Optimistic updates.** Save, approve and reject show on screen immediately. The logic is a pure reducer plus a small client class (`web/src/lib/review/`), not component state: confirmed server state with pending actions laid on top, so a refusal or a timeout simply removes the pending action. The reviewer gets a message saying why, and a conflict opens the dialog. If the socket drops, pending actions are undone, the page shows "Reconnecting", retries with backoff, and starts from a fresh snapshot.
- **"Live edits" means saved edits.** Keystrokes are not broadcast; other reviewers see an edit when it is saved, and see that someone is _editing_ (unsaved changes) in the presence list.
- **Reviewer name.** Entered on first visit and kept in the browser's `localStorage`. **This is not authentication.** Nothing checks who you are and anyone can pick any name, including one that is already online. The server records the name given when the connection joined.
- **Audit log.** Every successful edit, approve and reject is recorded with reviewer, ticket, time and, for edits, the text before and after. Refused and no-op requests are not recorded. It is shown in the side panel, returned by `GET /audit`, and readable through the MCP tool `list_audit_events`.
- **Safety.** Every WebSocket frame is parsed and validated (type, field types, name 1-40 characters with control and invisible characters stripped, draft 1-5,000 characters, integer version); malformed frames get an `error` reply and change nothing; frames over 16 KiB close the connection. The client validates server frames too. Names and drafts are rendered as text by React, never as HTML.
- **Accessibility.** Streamed text is in a box marked `aria-busy` while it grows; a separate polite live region says only "Writing a new draft" and "New draft ready, N words" (and errors), so screen readers are not read every token. Presence changes (someone joined or left) are announced politely; moving between tickets is not. Status is always an icon plus text. The conflict dialog is a native modal `<dialog>` (focus trapped, focus restored on close; Escape does not dismiss it, so a choice is required). The whole flow is covered by a keyboard-only Playwright test, and axe-core (WCAG 2 A/AA) runs on the page and on every review story in light and dark. Automated checks catch only part of what matters: I did not test with a screen reader.
- **Tracing.** `triage.stream` (provider, model, first-token ms, token count, outcome), `review.socket.message` (message type, outcome) and `review.action` (action, outcome, ticket id), in the same style as the existing spans. No span or log carries a draft, a ticket text or a reviewer name; a test checks this with sentinel strings.

**What is not done**

- **No authentication or authorisation.** Anyone who can reach the API can join, edit, approve and reject under any name, and read the audit log. The socket does not check the `Origin` header.
- **In-memory storage only.** The queue and the audit log live in the API process behind small `ReviewRepository` / `AuditRepository` interfaces, so a database could replace them later, but none exists: a restart resets everything (the audit log also keeps only the latest 1,000 events).
- **One server instance.** Presence and broadcasts live in the memory of one process; two API instances would not see each other's reviewers.
- **No live streaming test against real models.** Ollama streaming is tested with a mocked `fetch` (including a JSON line split across chunks and abort), and the hosted model's streaming with a mocked client. I did not run either against a real model: Ollama was not available on the machine where this was built, and no `ANTHROPIC_API_KEY` was available. The browser tests use the fake provider, so they prove that tokens render progressively, not that any real model streams well.
- **No time-to-first-token measurement.** The only first-token figure in the UI under the fake provider is its own artificial delay, which says nothing about a model; I did not measure a real one.
- No locking while someone is typing (conflicts are found when saving), no way to reopen a decided ticket, no rate limiting beyond the frame size limit, and the queue is a fixed seed (nothing creates tickets).

## Observability

Each request produces a `triage.request` span with a child `model.call` span carrying `llm.provider`, `llm.model`, `llm.latency_ms` and, when the provider reports them, `llm.input_tokens` / `llm.output_tokens`. The live review desk adds `triage.stream`, `review.socket.message` and `review.action` spans (see above). Spans go to the console by default and to OTLP/HTTP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Logs are JSON (pino). Ticket content is never logged or put on spans; a test asserts this with a sentinel string.

## MCP server

A read-only stdio MCP server in [`mcp/`](mcp/README.md) with two tools. `search_knowledge_base(query)` uses the same retrieval as the API (embeddings from local Ollama, keyword fallback) and returns the top 3 help-center articles and the retrieval mode. `list_audit_events(ticket_id?, limit?)` returns the review desk's audit log; because that log lives in the running API's memory, the tool makes one `GET /audit` to `TRIAGE_API_URL` (default `http://localhost:3001`) and returns an error result if the API is not running. Neither tool writes anything.

```json
{
  "mcpServers": {
    "ticket-triage": {
      "command": "/absolute/path/to/ticket-triage/node_modules/.bin/tsx",
      "args": ["/absolute/path/to/ticket-triage/mcp/server.ts"]
    }
  }
}
```

Or with Claude Code: `claude mcp add ticket-triage -- /absolute/path/to/ticket-triage/node_modules/.bin/tsx /absolute/path/to/ticket-triage/mcp/server.ts` (run `npm ci` first).

## Project layout

```
specs/          actors, use cases, features, acceptance criteria (tests cite AC-ids)
src/            NestJS API: triage/, review/ (queue, WebSocket gateway, audit), router/, pii/, providers/, retrieval/, observability/
test/           e2e tests of POST /triage and POST /triage/stream with the fake provider
kb/             help-center articles (Markdown) used for retrieval
eval/           dataset.jsonl (with expected article), runner, metrics, report
mcp/            MCP server and its README
web/            Next.js UI (triage page, /review desk), Storybook stories, Vitest unit tests, Playwright tests
docs/           how-it-was-built.md, screenshots (triage and review desk)
```

## Tests

```bash
npm run lint && npm run typecheck && npm test      # API, eval, MCP (202 tests, no network or model needed)
npm run test:cov                                   # coverage
cd web && npm ci && npm run lint && npm run typecheck && npm test && npm run build   # web: lint, types, 42 unit tests, build
cd web && npx playwright install chromium && npm run test:e2e   # 19 browser tests; starts the API (fake provider), the web app and Storybook
cd web && npm run storybook                        # component stories (with the a11y panel)
```

The unit tests cover the gateway over real sockets, the conflict logic and the in-memory repositories, the audit log, the SSE endpoint (including client disconnect and a provider that fails midway), the Ollama and Anthropic streaming adapters (mocked), and, in the web app, the optimistic-update store and the socket client (apply, confirm, rollback on refusal, rollback on timeout, remote update during a pending action, reconnect). The Playwright tests use two browser contexts for the review desk: presence, a saved edit appearing in the other window, a conflict resolved both ways, an approval shown live, a keyboard-only run, an optimistic edit rolled back after a refusal (using Playwright's WebSocket interception), a dropped socket, progressive rendering of the stream, Stop, error and dropped-connection states, and axe on the page and on every `Review/` story in light and dark. The review tests change the one in-memory queue, so they run in order in one worker and the Playwright config always starts a fresh API.

CI (`.github/workflows/ci.yml`) runs install, lint, typecheck, test and build for the API; install, lint, typecheck, unit tests and build for the web app; and, in a third job, the Playwright suite.

## More

- [`specs/`](specs/) — the requirements the code and tests are written against.
- [`docs/how-it-was-built.md`](docs/how-it-was-built.md) — how the work was split and reviewed.
- [`CONTRIBUTING.md`](CONTRIBUTING.md), [MIT license](LICENSE).
