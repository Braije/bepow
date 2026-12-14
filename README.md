# be-pow

![be-pow solving a proof of work](checking.png)

Proof-of-work **validation-ticket** component for web forms. The user ticks a checkbox; the component requests a challenge, solves it in a Web Worker, receives a **signed ticket**, and injects it into the form. The server verifies the ticket before accepting the submission.

**Stack:** Bun · vanilla JavaScript · native MySQL (`Bun.SQL`) · zero runtime dependency.

> Status: baseline with an automated Bun test suite. The approach is validated on this base; production rollout still requires the hardening notes below.

## What it is — and what it is not

be-pow is a **validation-ticket** component, not an anti-spam or anti-DDoS service.

The client solves a small proof of work; the `be-pow` server then issues a signed, one-time ticket; the component injects that ticket into the form. Your backend verifies it with `check` / `redeem` **before writing to the database**. That is the contract: a cheap per-attempt cost and a ticket you can trust, not a judgement about the visitor.

- It does **not** analyse content, score reputation, moderate messages or classify a visitor as human or bot.
- It does **not** absorb floods or protect the network. Edge rate limiting, a reverse proxy and a WAF remain necessary; the limits inside `be-pow` only protect its own routes.
- It **does** give you a simple validation step before `INSERT` / `UPDATE`, even when spam is not the concern.

The ticket is signed by the `be-pow` server after the proof of work; it is not generated freely by the client. The component only carries it into the form.

## Requirements

- **Bun 1.4+**
- **MySQL 8+** for host mode; the Docker stack includes MySQL
- **Docker Engine + Compose v2** for the Docker stack
- No `bun install` needed (no dependency).

## Getting started

For the all-in-Docker setup (app and MySQL), see [Docker](#docker) below.

1. Copy `.env.example` to `.env`, then set at least:

   ```ini
   BEPOW_MYSQL_URL=mysql://user:password@127.0.0.1:3306/bepow
   BEPOW_HMAC_SECRET=a-long-random-value
   ```

   The database does not need to exist yet: `bun run reset` creates it. The MySQL user must be allowed to `DROP` and `CREATE` the database.

2. Reset and initialize the database:

   ```sh
   bun run reset
   ```

   This drops the configured database, recreates it empty and applies `database/schema.sql`. It is destructive; when `BEPOW_ENV=production` or `NODE_ENV=production`, it also requires `BEPOW_RESET_CONFIRM=yes`.

3. Build and start:

   ```sh
   bun run build
   bun run start
   ```

4. Open <http://localhost:3100/demo>.

`bun run build` runs `build:js` (core + worker) then `build:css` (minified `dist/bepow.css`).

`bun run dev` watches the sources: server changes restart the process, client/worker/shared changes rebuild and restart, `public/bepow.css` rebuilds the stylesheet, other `public/` files only log, and `database/` changes only log a reminder to run `bun run reset`.

## Docker

The app and MySQL can run entirely in Docker. The MySQL service is internal only; the app is published on `127.0.0.1:3100`.

First start:

```sh
docker compose build
docker compose up -d mysql
docker compose run --rm bepow bun run reset
docker compose up -d bepow
```

Then open <http://localhost:3100/demo>.

- `docker compose run --rm bepow bun run reset` drops and recreates the database. Run it manually after a schema change; never from a Git hook.
- The database lives in the named volume `bepow_mysql_data`: `docker compose down` keeps it, `docker compose down -v` deletes it.
- `docker compose logs -f bepow` follows the app logs.
- The compose service overrides `BEPOW_MYSQL_URL` to `mysql://root:@mysql:3306/bepow`; `.env` supplies the other variables, including `BEPOW_HMAC_SECRET`.
- MySQL has no published host port; use `docker compose exec mysql mysql -uroot` for an administrative shell.
- The host `bun run dev` and the Docker app both use port `3100`; run one at a time.
- This compose file is a development setup: MySQL root has an empty password and is reachable only on the internal network. Use a managed database and least-privilege credentials in production.

### Git hooks

`bun run hooks:install` installs `pre-push`, `post-merge` and `post-rewrite` from `scripts/hook` into `.git/hooks/`.

- `pre-push`: runs `bun test`; a failure aborts the push and skips the refresh. On success it refreshes the Docker stack.
- `post-merge` / `post-rewrite`: after a `git pull` (merge, fast-forward or rebase), run the same refresh; a test failure skips the refresh.
- The refresh is `docker compose up -d --build --force-recreate`; Docker failures are logged to `.git/bepow-ci.log` and do not block Git.
- `BEPOW_TESTS=0` in `.env` disables the test step.
- The hooks never run `bun run reset`; database resets stay manual.

## How it works

```text
GET /rest/bepow/bepow.js
  → dynamic script: boot { now, assets, lockedUntil, seed } + minified core
    (the signed seed starts the page session window; no DB row)

POST /rest/bepow/challenge   { sid?, seed?, form_id, signals }
  → verifies the seed, creates the session if needed, PoW challenge + difficulty

Web Worker
  → finds a nonce such that sha256(challenge + ":" + nonce) starts with N hex zeros

POST /rest/bepow/solve       { sid, challenge_id, nonce, duration_ms }
  → { field: { name, value } }: hidden field (random name) + signed ticket

GET /rest/bepow/seed
  → signed seed only (no DB state), used by Refresh

Submission (developer backend)
  → check / redeem, then apply the application logic
```

- **Initialization:** the component renders nothing until its dictionary and stylesheet are ready; the English catalog is bundled, other EU27 languages are fetched, and a submit during that window is blocked.
- **No session row at page load:** the script returns a signed seed (`iat`/`exp`) shared by all instances on the page, so the gauge starts immediately; no `bepow_sessions` row exists yet. The first `POST /challenge` verifies the seed and creates that instance's session, capped by the seed expiry. There is no `POST /session`.
- **Refresh:** the inline Refresh link removes the ticket and fetches `GET /rest/bepow/seed` (signed, stateless), then restarts the component idle with a new session window.
- **Limits:** an in-memory sliding window limits script/seed/challenge/solve/check/redeem calls per visitor and per IP, and a per-process in-flight cap (`BEPOW_MAX_IN_FLIGHT`, 200) returns `503` with `Retry-After` when saturated. JSON bodies are capped at 10 KB, the demo form at 64 KB, and the server enforces a 128 KB hard cap. A rejected request returns `429` with `Retry-After` or `413 BODY_TOO_LARGE`. The HTTP server uses a 30 s idle timeout; MySQL connections use a 10 s connect timeout.
- **Terminal cleanup:** a challenge row is deleted once `solve` has processed it (success or failure); the session row is deleted after a successful `solve`. A later `solve` with the old session returns `SESSION_UNKNOWN`; a new `challenge` with a valid seed creates a fresh session. The ticket is self-contained.
- **Retention:** after `script`, `seed`, `challenge` and `redeem`, the server opportunistically purges expired sessions/challenges/tickets and stale visitors, at most once per `BEPOW_PURGE_INTERVAL_MS` (1 hour). Expiry keeps a 1-hour grace margin; visitor rows without a lock are removed after 30 days. The purge is throttled in MySQL through `bepow_meta`, so several processes cannot purge at the same time.
- **Session:** 5 min from the script load (seed), maximum 3 `solve` failures. Each instance creates its own session at its first challenge.
- **Hard lock:** on the 3rd server failure the visitor is locked for 15 min (a reload shows the same lock).
- **Gauge:** the square border is the lifetime gauge (page session seed before success, ticket after); it shrinks with the remaining time. Icons replace it in terminal states.
- **Mobile:** Pointer Events, targets ≥ 44 px, `prefers-reduced-motion`.

## Integration

The form submits normally, with the hidden ticket field. Your backend verifies the ticket with `check` (non-consuming) then `redeem` (atomic, one-time) before accepting the submission — in practice, before the `INSERT` / `UPDATE` that persists it.

The component must be inside a `<form>` and have a valid `name` attribute (`^[A-Za-z0-9_-]{1,64}$`): that is the `form_id`.

## Endpoints

| Method | Route | Purpose |
|---|---|---|
| GET | `/rest/bepow/bepow.js` | Script + boot with a signed seed (`no-store`) |
| GET | `/rest/bepow/bepow.js?lang=xx` | Forced locale: boot + core + one catalog, no detection |
| GET | `/rest/bepow/seed` | Signed, stateless seed for Refresh (`no-store`) |
| GET | `/rest/bepow/i18n/<lang>.json` | On-demand EU27 catalog (ETag) |
| POST | `/rest/bepow/challenge` | Verify the seed, create the session if needed, bind the form |
| POST | `/rest/bepow/solve` | Verify the nonce and issue the ticket |
| POST | `/rest/bepow/check` | **Non-consuming** verification |
| POST | `/rest/bepow/redeem` | Atomic consumption + `payload_hash` |
| POST | `/demo/submit` | Demo backend: redeems the ticket and redirects (no storage) |
| GET | `/healthz` | Readiness: DB ping + latency, schema version, uptime (`503` when the DB is down) |
| GET | `/metrics` | Process counters (seeds, sessions, challenges, solves, locks, redeems, rate limits, purge) |

The PoW is `hex(sha256(challenge + ":" + nonce))` with `difficulty` leading hex zeros. Default difficulty: 5.

## Localization

- EU27 catalogs; English is bundled in the core.
- Resolution: `lang` on the element → `<html lang>` → `navigator.languages` → `en`; region tags (`fr-FR`, `el-GR`) fall back to their base language.
- Non-English catalogs are fetched once from `/rest/bepow/i18n/<lang>.json` (ETag) and shared by all instances; a failure falls back to English silently.
- `bepow.js?lang=xx` forces one catalog, with no detection and no extra request; element `lang` attributes are then ignored.
- The `label` attribute overrides the localized default and is never translated.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `BEPOW_PORT` | `3100` | HTTP port |
| `BEPOW_MYSQL_URL` | `mysql://root:@127.0.0.1:3306/bepow` | `Bun.SQL` connection |
| `BEPOW_HMAC_SECRET` | (dev) | Session seed and ticket signatures, visitor keys |
| `BEPOW_ENV` | (unset) | `production` enables fail-closed configuration validation (`NODE_ENV` also works) |
| `BEPOW_SESSION_TTL_MS` | `300000` | Page session seed lifetime (5 min) |
| `BEPOW_CHALLENGE_TTL_MS` | `120000` | Challenge lifetime |
| `BEPOW_TOKEN_TTL_MS` | `300000` | Ticket lifetime |
| `BEPOW_LOCK_MS` | `900000` | Hard visitor lock (15 min) |
| `BEPOW_DIFFICULTY` | `5` | Required hex zeros |
| `BEPOW_MAX_ATTEMPTS` | `3` | Solve failures per session |
| `BEPOW_RATE_WINDOW_MS` | `60000` | Sliding-window size for request limits |
| `BEPOW_RATE_VISITOR_MAX` | `30` | Calls per visitor and per action inside the window |
| `BEPOW_RATE_IP_MAX` | `600` | Calls per IP and per action inside the window |
| `BEPOW_MAX_IN_FLIGHT` | `200` | Maximum concurrent requests per process; excess requests get `503` |
| `BEPOW_PURGE_INTERVAL_MS` | `3600000` | Minimum delay between two opportunistic purges |
| `BEPOW_PURGE_BATCH_SIZE` | `500` | Rows deleted per `DELETE ... LIMIT` batch |
| `BEPOW_PURGE_MAX_BATCHES` | `20` | Maximum batches per table and per purge |
| `BEPOW_PURGE_EXPIRY_MARGIN_MS` | `3600000` | Grace period after a row expires before deletion |
| `BEPOW_VISITOR_RETENTION_MS` | `2592000000` | Stale visitor retention (30 days) |
| `BEPOW_COOKIE_SECURE` | `false` | Force `Secure` on the visitor cookie |
| `BEPOW_TRUST_PROXY` | `false` | Use `X-Forwarded-For` / `X-Real-IP` behind a reverse proxy |

In production (`BEPOW_ENV=production` or `NODE_ENV=production`), the server refuses to start without an explicit `BEPOW_HMAC_SECRET` of at least 32 characters and an explicit `BEPOW_MYSQL_URL`. Development keeps the defaults and logs a warning.

Rate limits are per process and in memory. With several server instances, either accept a per-instance budget or enforce a coarse limit at the reverse proxy; restarting the process resets the counters.

`bun run reset` additionally reads `BEPOW_RESET_CONFIRM`; when `BEPOW_ENV=production` or `NODE_ENV=production`, it refuses to drop the database unless the value is `yes`, `true` or `1`.

## Accessibility

Scope: this section covers only the `<be-pow>` component. The host form — its fields, labels, validation messages, submit buttons, error display and tab order outside the component — is the integrator's responsibility. Focus management stays inside `<be-pow>` and never moves focus into host form fields.

- Native checkbox and `<label>`: keyboard `Tab` / `Space`, disabled state exposed by the platform.
- The square, gauge and icons are `aria-hidden`; the checkbox carries one concise accessible name and a static help description.
- Normal status changes go through a single visually hidden polite `role="status"` region; errors go through a separate assertive `role="alert"`. The visible status mirrors the message for sighted users and is `aria-hidden`, so the same text is not exposed through two accessible channels. Exact remaining time and hash progress remain available as non-live `sr-only` text and are not announced on every update.
- `aria-disabled="true"` is exposed during `checking` and `success`; `aria-busy` is set while solving. `aria-invalid` / `aria-errormessage` are reserved for genuine input validation and are not set by current operational errors; those use the alert only.
- The root is a named `role="group"` using the instance context only. The checkbox description contains static help only. Live and alert messages prefix the instance context only when several `<be-pow>` instances are present on the page; Refresh has a concise name without repeated context.
- On lock or expiry, focus moves to Refresh or, when Refresh is unavailable, to the named component group; a failed Refresh returns focus to Refresh. After a successful refresh it returns to the named component group in idle (no focus ring, the square turns blue). The visible status is never a focus target.
- The gauge is `aria-hidden`; remaining-time milestones (1 minute, 30 seconds, expiry) are announced selectively. The root `lang` follows the active translator locale.
- A `:focus-visible` outline is provided on Refresh; the box itself has no outline (product decision). A `forced-colors` fallback uses system colors.
- `prefers-reduced-motion` disables transitions and the dashed animation.
- Manual validation matrix: NVDA/Chrome, VoiceOver/Safari, TalkBack/Chrome Android, keyboard, 200% zoom, forced colors and reduced motion. Not run yet in this environment.

## Security — read this

- `event.isTrusted` is a **cheap filter**: CDP (Playwright/Puppeteer) produces trusted events. PoW is a **cost**, not a wall.
- The value comes from the server: difficulty, TTLs, per-visitor/per-IP rate limits, one-time tickets, `payload_hash`, visitor locks. It raises the cost per attempt; it does not classify visitors or stop a flood.
- The be-pow server never stores the form payload: `/demo/submit` redeems the ticket and redirects, and only an optional `payload_hash` is kept in `bepow_tickets`.
- The `bepow_vid` cookie (HttpOnly, SameSite=Lax, 24 h) is an opaque visitor identifier, not an authentication bearer. A **server fingerprint** (hashed IP + User-Agent + language) is the fallback key used to find the lock when the cookie is cleared or blocked. Behavioral signals (clicks, pointer moves, touch, screen, timezone, etc.) are stored alongside it for risk analysis. This is personal data: security purpose, bounded retention (see purge), to be documented by the integrator.
- Production configuration fails closed: a missing or short HMAC secret, or a missing explicit database URL, stops the server at startup.
- Request bodies are capped (10 KB JSON, 64 KB demo form, 128 KB hard server limit) and all captcha/API endpoints are rate-limited. Apply a coarse limit at the edge as well when several instances run behind a proxy.
- The ticket does not replace a CSRF token.
- Without JavaScript, `be-pow` does not work. There is no fallback validation path: the server only accepts the signed ticket, so integrators must decide whether that exclusion is acceptable. One `be-pow` per form.

## Structure

```
src/client/     component, view, i18n, API, signals, worker wrapper, SHA-256
src/worker/     nonce search loop
src/server/     Bun.serve, sessions, tickets, visitors, routes
src/shared/     shared constants and EU27 catalogs
public/         component CSS source, demo
database/       single schema.sql (applied by bun run reset)
scripts/        reset, Git hooks, dev watcher
tests/          Bun unit tests + optional MySQL integration test
Dockerfile      Bun app image
compose.yaml    app + MySQL services and volume
dist/           built core, worker and minified CSS (gitignored)
```

## Tests

```sh
bun test
```

Covers configuration validation, canonical payloads, SHA-256/HMAC helpers, ticket decoding/expiry, i18n catalog parity, rate limiting, purge batching and schema checks. No database is required.

The integration test starts a real server against a **separate** MySQL database and exercises the full protocol (seed → challenge → solve → check/redeem → replay), terminal cleanup, the failure lock and body caps:

```sh
BEPOW_TEST_MYSQL_URL=mysql://root:@127.0.0.1:3306/bepow_test bun test tests/integration.test.js
```

`BEPOW_TEST_MYSQL_URL` must differ from `BEPOW_MYSQL_URL`; the test refuses to run against the development database. It drops and recreates the test database with `bun run reset`, so the database does not need to exist beforehand. Never point `BEPOW_TEST_MYSQL_URL` at the development database.

Inside the Docker network, the same tests run without publishing a MySQL port:

```sh
docker compose run --rm bepow bun test
docker compose run --rm -e BEPOW_TEST_MYSQL_URL=mysql://root:@mysql:3306/bepow_test bepow bun test tests/integration.test.js
```

## Troubleshooting

- **`dist/bepow.js is missing`** → `bun run build`.
- **`dist/bepow.css is missing`** → `bun run build` (the server refuses to start without the built stylesheet).
- **EADDRINUSE** → the port is already used by another project or by the host watcher; choose another `BEPOW_PORT`, stop the host watcher, or stop the Docker stack.
- **Docker: the app restarts before the first reset** → run `docker compose up -d mysql`, `docker compose run --rm bepow bun run reset`, then `docker compose up -d bepow`.
- **Docker: full database reset** → `docker compose down -v`, then the first-start sequence above. This deletes the MySQL volume.
- **MySQL connection failed** → check `BEPOW_MYSQL_URL`, then run `bun run reset` to recreate the database.
- **`The bepow_meta table is missing` or `Unsupported schema version`** → run `bun run reset`; it drops and recreates the database from `database/schema.sql`.
- **`429 RATE_LIMITED`** → the visitor or IP budget is exhausted; wait for `Retry-After` or raise `BEPOW_RATE_VISITOR_MAX` / `BEPOW_RATE_IP_MAX`.
- **`503 SERVER_BUSY`** → the process reached `BEPOW_MAX_IN_FLIGHT`; retry after the `Retry-After` delay or raise the cap.
- **`413 BODY_TOO_LARGE`** → the JSON body exceeds 10 KB or the demo form exceeds 64 KB.
- **The gauge expires immediately** → the server/client clocks are offset; the component compensates with the boot `now`, so check that the boot is injected correctly.
- **Nothing happens on click** → the console should show a `be:pow:error` event (`FORM_MISSING`, `INVALID_NAME`, `BOOT_MISSING`, etc.).
- **Full reset** → `bun run reset` drops the database, recreates it empty and applies `database/schema.sql`. No upgrade path is kept.
