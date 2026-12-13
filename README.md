# be-pow (POC)

![be-pow solving a proof of work](checking.png)

Proof-of-work captcha web component. The user ticks a checkbox; the component requests a challenge, solves it in a Web Worker, receives a **signed token**, and injects it into the form. The server verifies the token before accepting the submission.

**Stack:** Bun · vanilla JavaScript · native MySQL (`Bun.SQL`) · zero runtime dependency.

> Status: POC / baseline. No automated tests yet — the approach must be validated on this base.

## Requirements

- **Bun 1.4+**
- **MySQL 8+**
- No `bun install` needed (no dependency).

## Getting started

1. Create the database:

   ```sql
   CREATE DATABASE bepow CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```

2. Copy `.env.example` to `.env`, then set at least:

   ```ini
   BEPOW_MYSQL_URL=mysql://user:password@127.0.0.1:3306/bepow
   BEPOW_HMAC_SECRET=a-long-random-value
   ```

3. Apply the schema (create the tables):

   ```sh
   bun run migrate
   ```

4. Build and start:

   ```sh
   bun run build
   bun run start
   ```

5. Open <http://localhost:3100/demo>.

`bun run build` runs `build:js` (core + worker) then `build:css` (minified `dist/bepow.css`).

`bun run dev` watches the sources: server changes restart the process, client/worker/shared changes rebuild and restart, `public/bepow.css` rebuilds the stylesheet, other `public/` files only log.

## How it works

```text
GET /rest/bepow/bepow.js
  → dynamic script: signed boot { sid, iat, exp, now, assets, lockedUntil } + minified core

POST /rest/bepow/challenge   { sid, form_id, signals }
  → PoW challenge + difficulty

Web Worker
  → finds a nonce such that sha256(challenge + ":" + nonce) starts with N hex zeros

POST /rest/bepow/solve       { sid, challenge_id, nonce, duration_ms }
  → { field: { name, value } }: hidden field (random name) + signed token

Submission (developer backend)
  → check / redeem, then apply the application logic
```

- **Initialization:** the component renders nothing until its dictionary and stylesheet are ready; the English catalog is bundled, other EU27 languages are fetched, and a submit during that window is blocked.
- **No session at page load:** the script request creates the signed boot session; the component creates a session only when the visitor ticks the box (or clicks Refresh).
- **Terminal cleanup:** a challenge row is deleted once `solve` has processed it (success or failure); the session row is deleted after a successful `solve`. The ticket is self-contained, so later calls answer `SESSION_UNKNOWN` / `CHALLENGE_UNKNOWN` instead of `SESSION_SOLVED` / `CHALLENGE_CONSUMED`.
- **Session:** 5 min, maximum 3 `solve` failures.
- **Hard lock:** on the 3rd server failure the visitor is locked for 15 min (a reload shows the same lock).
- **Gauge:** the square border is the lifetime gauge (session before success, token after); it shrinks with the remaining time. Icons replace it in terminal states.
- **Mobile:** Pointer Events, targets ≥ 44 px, `prefers-reduced-motion`.

## Integration

The form submits normally, with the hidden token field. Your backend verifies the token with `check` (non-consuming) then `redeem` (atomic, one-time) before accepting the submission.

The component must be inside a `<form>` and have a valid `name` attribute (`^[A-Za-z0-9_-]{1,64}$`): that is the `form_id`.

## Endpoints

| Method | Route | Purpose |
|---|---|---|
| GET | `/rest/bepow/bepow.js` | Script + signed boot (`no-store`) |
| GET | `/rest/bepow/bepow.js?lang=xx` | Forced locale: boot + core + one catalog, no detection |
| GET | `/rest/bepow/i18n/<lang>.json` | On-demand EU27 catalog (ETag) |
| POST | `/rest/bepow/session` | New session (respects locks) |
| POST | `/rest/bepow/challenge` | Request a challenge |
| POST | `/rest/bepow/solve` | Verify the nonce and issue the token |
| POST | `/rest/bepow/check` | **Non-consuming** verification |
| POST | `/rest/bepow/redeem` | Atomic consumption + `payload_hash` |
| POST | `/demo/submit` | Demo backend: redeems the token and redirects (no storage) |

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
| `BEPOW_HMAC_SECRET` | (dev) | Boot/token signatures and visitor keys |
| `BEPOW_SESSION_TTL_MS` | `300000` | Session lifetime (5 min) |
| `BEPOW_CHALLENGE_TTL_MS` | `120000` | Challenge lifetime |
| `BEPOW_TOKEN_TTL_MS` | `300000` | Token lifetime |
| `BEPOW_LOCK_MS` | `900000` | Hard visitor lock (15 min) |
| `BEPOW_DIFFICULTY` | `5` | Required hex zeros |
| `BEPOW_MAX_ATTEMPTS` | `3` | Solve failures per session |
| `BEPOW_COOKIE_SECURE` | `false` | Force `Secure` on the visitor cookie |
| `BEPOW_TRUST_PROXY` | `false` | Use `X-Forwarded-For` / `X-Real-IP` behind a reverse proxy |

## Accessibility

Scope: this section covers only the `<be-pow>` component. The host form — its fields, labels, validation messages, submit buttons, error display and tab order outside the component — is the integrator's responsibility. Focus management stays inside `<be-pow>` and never moves focus into host form fields.

- Native checkbox and `<label>`: keyboard `Tab` / `Space`, disabled state exposed by the platform.
- The square, gauge and icons are `aria-hidden`; the checkbox carries the label and a screen-reader help text.
- Normal status changes go through a polite live region; errors go through an assertive `role="alert"`. Hash progress stays visual and is not announced.
- `aria-invalid` / `aria-errormessage` are set on errors; `aria-busy` is set on the checkbox while solving.
- On lock or expiry, focus moves to Refresh (or to the status when Refresh is disabled); after a successful refresh it returns to the component container in idle (no focus ring, the square turns blue).
- The gauge is `aria-hidden`; remaining-time milestones (1 minute, 30 seconds, expiry) are announced selectively.
- Borders and focus rings target a 3:1 contrast ratio; a `forced-colors` fallback uses system colors.
- `prefers-reduced-motion` disables transitions and the dashed animation.
- Manual validation matrix: NVDA/Chrome, VoiceOver/Safari, TalkBack/Chrome Android, keyboard, 200% zoom, forced colors and reduced motion. Not run yet in this environment.

## Security — read this

- `event.isTrusted` is a **cheap filter**: CDP (Playwright/Puppeteer) produces trusted events. PoW is a **cost**, not a wall.
- The anti-bot value comes from the server: difficulty, TTLs, rate limits, one-time tokens, `payload_hash`, visitor locks.
- The be-pow server never stores the form payload: `/demo/submit` redeems the token and redirects, and only an optional `payload_hash` is kept in `bepow_tickets`.
- The `bepow_vid` cookie (HttpOnly, SameSite=Lax) is the primary identity; a **server fingerprint** (hashed IP + User-Agent + language) is the fallback key used to find the lock when the cookie is cleared or blocked. Behavioral signals (clicks, pointer moves, touch, screen, timezone, etc.) are stored alongside it for risk analysis. This is personal data: security purpose, short retention, to be documented.
- The token does not replace a CSRF token.
- Without JavaScript, the captcha does not work. One `be-pow` per form in this POC.

## Structure

```
src/client/     component, view, i18n, API, signals, worker wrapper, SHA-256
src/worker/     nonce search loop
src/server/     Bun.serve, sessions, tokens, visitors, routes
src/shared/     shared constants and EU27 catalogs
public/         component CSS source, demo
migrations/     MySQL schema (single 001_init.sql)
scripts/        migration, dev watcher
dist/           built core, worker and minified CSS (gitignored)
```

## Troubleshooting

- **`dist/bepow.js is missing`** → `bun run build`.
- **`dist/bepow.css is missing`** → `bun run build` (the server refuses to start without the built stylesheet).
- **EADDRINUSE** → the port is already used by another project; choose another `BEPOW_PORT` (default 3100) or free the port.
- **MySQL connection failed** → check `BEPOW_MYSQL_URL`, the database and `bun run migrate`.
- **The gauge expires immediately** → the server/client clocks are offset; the component compensates with the boot `now`, so check that the boot is injected correctly.
- **Nothing happens on click** → the console should show a `be:pow:error` event (`FORM_MISSING`, `INVALID_NAME`, `BOOT_MISSING`, etc.).
- **Full reset** → drop and recreate the database, then run `bun run migrate`. No incremental migration is kept.
