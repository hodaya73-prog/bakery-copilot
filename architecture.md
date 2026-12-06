# architecture.md — Bakery Copilot

The drawing, where each box runs, the limits, and every decision with its reason. Keep it current in the same commit as the change.

## Components

```
 Browser (UI)            Backend (FastAPI, one service)              Anthropic
 static/index.html  --->  /api/chat  --> agent loop --------------->  Claude API
 app.js, styles.css <---  SSE stream <-- text + tool events          (model, per token)
                             |        \
                             |         tools: sales_query · lookup_supplier · log_invoice
                             v
                          Postgres (Railway plugin)  <---  cron service: python -m app.digest (07:30)
                          users · chats · conversations (log) · messages · runs · invoices · suppliers · sales
```

Four layers, one external dependency. Everything on the left and in the middle is ours and runs on Railway; the model is rented per token.

## Flows

- **Chat turn.** UI posts `{conversation_id, message, image?}` → auth cookie checked → three limits checked → user message saved → system prompt (with today's date, the data range and the branch names, all read from the data) + last 20 messages + current message → model stream. Text deltas are forwarded to the UI as they arrive. If the model asks for a tool, the backend runs it, appends the result, and calls the model again (max 6 rounds). At the end: one assistant message, one `runs` row with tokens and cost. A dropped connection saves no partial assistant message; the run is marked `aborted`.
- **Invoice.** The image travels inside the same turn as a content block plus an `image reference` string. The model calls `lookup_supplier`, then `log_invoice` with `source_ref` = that reference. The tool, not the prompt, enforces: duplicate → existing row; unreadable amount → `needs_a_look`; over ₪5,000 → `flagged`.
- **Digest.** The cron service runs `app/digest.py`: reads yesterday's invoices and runs, prints six lines, POSTs them to `DIGEST_WEBHOOK_URL` if set. `POST /internal/digest` with `X-Cron-Secret` does the same by hand.

## Storage

Postgres on Railway (`DATABASE_URL` from the plugin); SQLite locally and in tests. Tables and their keys:

| Table | Key | Notes |
|---|---|---|
| users | name (unique) | typed at login; no passwords per user |
| chats | id | the app's chat list: belongs to one user; title = first message (this was `conversations` until 2026-11-11) |
| conversations | none (log) | one row per question, written when the turn ends: `conversation_id`, `user_id`, `user_name`, `message`, `time_message_sent` (when the question came in), `time_answer_sent` (when the reply finished; empty when no reply was saved), both UTC. For people reading the database in Railway; nothing in the app reads it |
| messages | id | role, text only; `has_image` flag; image bytes are never stored |
| runs | id | one per model turn: tokens, cost_usd, tool_calls, status, duration |
| invoices | `source_ref` (unique) · (supplier, invoice_number) | the dedup keys; status logged / needs_a_look; flagged |
| suppliers | id | seeded from data/suppliers.csv |
| sales | id | seeded from data/bakery_sales.csv; read-only through `sales_query` |
| schema_version | version | 1; created with `create_all` at start |

## Model

`claude-opus-5-5`, effort `medium`, max 2,048 output tokens, adaptive thinking (the model's default). Server-side fallbacks on (`fallbacks: "default"`), so a safety refusal on the primary model is retried on a substitute before we show the user anything. System prompt cached (`cache_control`), tools first and stable so the prefix stays cacheable. Change the model or effort in Variables, not in code; run the evals after.

## Limits

| Layer | Number | Where enforced |
|---|---|---|
| Users → us | 30 messages per user per hour; images ≤ 5 MB | `app/limits.py`, before the model is called |
| Us → model | SDK retries with backoff on 429/529 (2 retries) | Anthropic SDK client |
| Us → wallet | $3.00 per local day across the app | `app/limits.py` from the `runs` table |
| Tool loop | max 6 model rounds per turn; tool results truncated at 12,000 chars | `app/agent.py` |

## Hosting

One Railway project, three things in it: the **web service**, built by Railway's default Railpack builder straight from `requirements.txt` with the Python version in `.python-version` (no Dockerfile), the **Postgres plugin**, and the **digest cron service** from the same repo (start command `python -m app.digest`, schedule `30 4 * * *`; Railway cron is UTC, so that is 07:30 Israel in summer and 06:30 in winter). All three are described in one file, `.railway/railway.ts` (Railway's Infrastructure as Code): start commands, the `/health` check, restart policies and the cron schedule. Railway does not read that file at deploy time; `railway config plan` shows the drift between the file and the project, and `railway config apply` applies it. The file does not manage variables: secrets live only in the Variables tab. The npm package under `.railway/` exists only so the CLI can evaluate the file, and it stays out of the repo root so Railpack keeps seeing a Python project. Deploy on push to `main`. Expected hosting cost: $4 to $6 a month (see README); the model bill is separate.

## Secrets

`ANTHROPIC_API_KEY`, `APP_PASSWORD`, `APP_SECRET`, `DATABASE_URL`, `CRON_SECRET`, `DIGEST_WEBHOOK_URL`. Locally in `.env` (gitignored); on Railway in the service's Variables tab, shared with the cron service through a reference variable. `.env.example` lists the names with no values. The grep test in practice.md must come back empty on every commit.

## Observability

- Railway logs per service (requests, errors, startup seed report).
- `runs` table: every model turn with status (`ok`, `refusal`, `error`, `aborted`), tokens and cost. The digest reads it.
- `GET /api/stats`: spend today vs cap, messages this hour.
- `evals/history.csv`: pass rate per run, per git sha, with tokens and cost.

## Decisions

| Date | Decision | Reason | Would change it if |
|---|---|---|---|
| 2026-10-17 | One service serves UI and API | Ten users; a CDN or a second service is cost and a second deploy for nothing | Traffic from the public web, or a separate frontend team |
| 2026-10-17 | Postgres over Airtable | Chat history grows fast; Airtable's record cap and rate limit would be hit within weeks | Non-developers must edit rows by hand daily |
| 2026-10-17 | Structured `sales_query` tool, no SQL from the model | Least access: the model cannot read or change anything but sales; testable | A genuine need for ad-hoc analysis the parameters cannot express |
| 2026-10-17 | Images not stored | Cheaper, smaller database, fewer privacy questions; the row is the record | A requirement to show the original invoice later |
| 2026-10-17 | Shared password + typed name, not accounts | One business, ten people, no admin; per-user limits still work | A second client, or a client who wants per-person access control |
| 2026-10-17 | `create_all` + schema_version, no migration tool yet | Schema v1 has no history to migrate; keep the dependency list short | The first schema change after production data exists → add Alembic |
| 2026-10-17 | Digest as a Railway cron service, not an external pinger | Same repo, same variables, runs for seconds, costs cents | Railway removes cron, or the digest needs to run in several regions |
| 2026-10-27 | Railpack build, no Dockerfile | The Dockerfile only pinned Python and ran pip; Railway's default builder does the same from `requirements.txt` and `.python-version`, one file less to keep current | A system package (apt) or a multi-stage build is needed, or Railway drops Railpack |
| 2026-10-27 | Infrastructure as Code (`.railway/railway.ts`) instead of `railway.json` | Railway deprecated config-as-code files (they stop working on 2026-12-01); one IaC file describes both services, so the cron service needs no config path of its own | Railway changes the IaC format again, or a setting the DSL cannot express |
| 2026-11-04 | Chat history is resent as text only; the system prompt says earlier replies were tool-checked and must not be re-checked or retracted unasked | The first live chats showed the model, seeing its old figures without the tool calls behind them, re-running tools on unrelated turns and telling users their searches "never ran" (issue #2). A prompt rule fixes it with no schema change | The eval `no_recheck_after_off_topic` regresses → store a compact tool trace per message and replay it (a schema change, so add Alembic first) |
| 2026-11-11 | `conversations` is a readable log (one row per question, with `user_name` and two times); the app's chat list moved to `chats` | The owner reads the database in Railway and wants the sign-in name and the times beside the ids. The log is written once per turn and never read by the app, so it is a plain table with no primary key. A one-time step in `init_db` drops the old empty `conversations`, `messages` and `runs` and lets `create_all` rebuild them; it refuses, with a message, if any of them holds rows. A second one-time step renames the two time columns (first named `time_user_entered` and `time_message_sent`) and keeps their values. This replaced an earlier view `conversations_with_user` (same day) | Chats must be kept across this switch, or another table needs a change → add Alembic |
| 2026-11-11 | The page and `/static/*` are sent with `Cache-Control: no-cache` (ETag revalidation) | The files have fixed names and no expiry, so after a deploy a browser kept showing the old stylesheet for hours (the owner saw the new design locally but not on the live site). `no-cache` makes the browser ask first; unchanged files answer 304, so it costs almost nothing | The UI grows past a few small files, or goes behind a CDN → fingerprinted file names with long-lived caching |
| 2026-11-23 | Security headers with a strict Content-Security-Policy on every response (`app/security.py`); HSTS in production only | The review in `SecurityProblems.md` (SP-07) found none. The policy allows only this site's own scripts, styles, fonts and images and no inline script, so it also stops injected script if a reply ever slips through. It needs the page to stay free of inline script, `style=` attributes and third-party hosts; `tests/test_frontend_static.py` guards that | The UI needs a third-party script or inline code → add that source to the policy by name, never `'unsafe-inline'` |
| 2026-11-23 | Replies are drawn by our own small `static/render.js` (escape first, then add tags), not the `marked` library from a CDN | A reply comes from the model and can be steered by hostile text; `marked` passed raw HTML through into `innerHTML` (SP-01), and the CDN script had no integrity check (SP-11). Escaping first makes raw HTML visible text by construction; no new dependency and no third-party script. Tested with Node in `tests/js/render_check.js` | A reply format we need (nested lists, footnotes) that is costly to add → adopt a maintained renderer plus a sanitiser, self-hosted, after asking |
| 2026-11-23 | Login throttle per client address (8 wrong passwords in 10 minutes, then 429), in memory; every login, throttle, limit hit and cron-secret failure goes to the log as one line | One shared password is the only gate (SP-02, SP-17). The address is the last `X-Forwarded-For` entry, which Railway's proxy appends. Memory is enough for one replica | More than one replica, or a distributed guessing run → keep the counts in the database and alert through the digest webhook |
| 2026-11-23 | A request body must declare its length and may not exceed the upload limit plus 64 KB, checked from the headers before any body is read; the image field has a `max_length`; validation errors no longer echo the input | FastAPI reads and parses the whole body before a route's sign-in check (SP-03) | Larger uploads are wanted → raise `MAX_UPLOAD_MB`, which moves both limits |
| 2026-11-23 | A missing `APP_ENV` means production; production needs a password of at least 16 characters; public `/health` returns only the status, the detail needs `X-Cron-Secret`; no `/openapi.json` | Fail closed by default and say less to strangers (SP-05, SP-08, SP-09). `.env.example` sets `APP_ENV=local` for development | Ops need `/health` detail without a secret → put it behind a sign-in instead |
| 2026-12-06 | Times the API sends carry a UTC marker (`2026-12-06T06:59:39+00:00`) through `utc_iso()` in `app/db.py`; the database still stores naive UTC | The page showed reopened chats two hours early: a time with no zone is read by the browser as local time (QA-04). Marking it lets the browser convert to the viewer's own zone, with no timezone setting in the app | The database column type changes to timezone-aware → drop the helper's `replace` |
| 2026-10-28 | Public repository, history restarted as one commit | No secrets live in the code (they are in Variables) and the dataset is mock data; a fresh history keeps the owner's personal email out, and the old private repo is kept as `bakery-copilot-archive` | Real client data or client-specific configuration has to be committed |
