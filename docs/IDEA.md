# IDEA — be-pow

> **Status:** v0.2 design — implemented POC, baseline for further work.
> **Date:** 2026-12-11
> **Stack:** Bun · vanilla JavaScript · native MySQL (`Bun.SQL`) · zero runtime dependency.

## 1. Vision

`<be-pow>` is a proof-of-work captcha web component. The user ticks a checkbox; the component requests a challenge from the API, solves it in a Web Worker, receives a **signed token**, injects it into the form through a hidden field, then the server verifies that token before accepting the submission.

Guiding principles:

- **KISS / YAGNI / DRY / SOLID**, without over-engineering.
- **Zero framework**, zero TypeScript, zero PHP.
- **Bun only** (build, tests, server) + native MySQL.
- **Strict CSP friendly**: no Shadow DOM, no inline code, no eval.
- **Mobile first**.
- **Integration flexibility**: the developer chooses how to validate the token.

## 2. Functional requirements

- Custom element: `<be-pow>`.
- Checkbox; the accepted click must be `event.isTrusted`.
- Loading state during solving (the "worker" animation will be defined later).
- On click: REST request to obtain the challenge.
- Success: generated token, `<input>` field (name imposed by the challenge + value), `be:pow:success` event.
- Failure: `be:pow:error` event, maximum 3 attempts.
- The component must be inside a `<form>`, otherwise error.
- Required `name` attribute = `form_id`, `^[A-Za-z0-9_-]{1,64}$`.
- The form may point to `rest/bepow` (proxy mode); no action constraint in developer modes.
- Reload before exhaustion = new session; after exhaustion = 15 min hard lock.
- Circular visual timer; refresh after expiry; mobile supported.

## 3. Verified environment

- **Bun 1.4.5** installed.
- `Bun.SQL` accepts a `mysql://` URL → MySQL without `mysql2`, without an ORM.
- `Bun.CryptoHasher` available → server-side HMAC/SHA-256.
- No runtime dependency needed.

## 4. Decisions

| Topic | Decision |
|---|---|
| Language | Vanilla JavaScript, ES modules, light JSDoc (no TypeScript) |
| Tooling | `bun build`, `bun run`; tests deferred until the approach is validated |
| UI | Light DOM, `bp-*` classes, external CSS, CSS variables |
| CSP | No inline script/style, no `eval`, same-origin worker and CSS |
| PoW | External classic Web Worker (`worker-src 'self'`), pure-JS SHA-256 |
| Script | `bepow.js` generated dynamically per request, signed boot, 5 min TTL |
| Timer | SVG circle, `stroke-dashoffset` updated via attributes |
| Mobile | Pointer Events, targets ≥ 44 px, `touch-action: manipulation`, reduced motion |
| Attempts | 3 failures per session; reload before exhaustion = new session |
| Hard lock | 3 failures → 15 min visitor lock, survives reload, displayed with a countdown |
| Identity | First-party cookie + server fingerprint fallback (IP/UA/language) + behavioral signals |
| Validation | Mode A by default, B opt-in, C exposed as an API |

## 5. Playwright, tests and security

An E2E test that clicks and solves the challenge is **proof that an automated agent can pass the captcha**. This is true for any purely JS captcha: Playwright/Puppeteer go through CDP and produce `isTrusted: true` events.

Consequences:

- No Playwright "success" suite in the v0 scope.
- `isTrusted` remains a **cheap filter** against naive JS bots, not a security boundary.
- PoW is a **cost**, not a wall; bepow's value comes from server-side controls: difficulty, rate limits, one-time tokens, payload hash, locks, risk signals.

v0 tests:

1. Unit tests (planned): SHA-256 vectors, token signature/expiry/replay/payload hash, visitor locks (3 failures → 15 min), `name` validation, timer calculations.
2. Server abuse tests (planned): forged/expired/replayed token, different payload, unknown `form_id`, rate-limit excess → all rejected.
3. Manual desktop + iOS/Android checklist.

## 6. Light DOM and strict CSP

- No Shadow DOM: the component lives in the page DOM.
- Styles scoped with the `bp-` prefix + `bepow.css` loaded through a same-origin `<link>`.
- Theming through CSS variables (`--bepow-accent`, etc.).
- No manipulated `style` attribute: the SVG timer uses `stroke-dashoffset`/`stroke-dasharray` attributes; states use classes.
- Worker in an external file (`new Worker(url)`), never a Blob → `worker-src 'self'`.
- Same-origin API → `connect-src 'self'`.
- The token hidden field is an `<input type="hidden">` in the light DOM, so it is submitted with the form.

## 7. "Encoded => Crypto": what is possible

**Impossible:** encrypt client-side JS. The key would be in the browser; encoding or obfuscation is only friction. We also avoid `atob` + `eval` (incompatible with CSP).

**What we do:**

- `GET /rest/bepow/bepow.js` returns a file **unique per load**:
  - header `const __BEPOW_BOOT__ = { sid, iat, exp, now, assets, lockedUntil, sig }`;
  - `sig = HMAC(secret, JSON(sid, iat, exp, assets, lockedUntil))`;
  - followed by the **pre-built minified core**, composed in server memory (no per-request bundling);
  - `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.
- The signature guarantees boot **integrity** (the displayed expiry cannot be forged); the database remains authoritative: an expired `sid` is rejected by the server (410).
- The server `now` is embedded → the client computes the clock offset and displays an accurate countdown even when the mobile clock is wrong.
- **Refresh:** `POST /rest/bepow/session` returns a new signed boot and checks the visitor lock. No script reinjection.
- The file is not cacheable (accepted consequence). CDN/SRI-compatible alternative: static core + separate boot JSON.

Useful crypto: **HMAC-signed token**, **SHA-256 PoW**, **HMAC visitor key**, constant-time comparison.

## 8. Glossary

| Term | Meaning |
|---|---|
| **Session** | Unique boot, 5 min TTL, 3 attempts |
| **Challenge** | PoW problem, short TTL (~120 s) |
| **Token** | Signed token issued after success, carried in the hidden field |
| **Visitor** | Risk identity (cookie + fingerprint + signals), owns the 15 min lock |

## 9. Nominal flow

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant C as be-pow
    participant W as Worker
    participant API as rest/bepow
    participant DB as MySQL / target

    U->>API: GET bepow.js (script)
    API-->>U: core + signed boot (sid, exp, now)
    U->>C: checkbox click (isTrusted)
    C->>API: POST challenge { sid, form_id, signals }
    API-->>C: challenge, difficulty, expires_at
    C->>W: solve(challenge, difficulty)
    W-->>C: nonce (+ progress)
    C->>API: POST solve { sid, challenge_id, nonce, duration_ms }
    API-->>C: field { name, value }
    C->>C: hidden input (light DOM) + be:pow:success event
    U->>API: submit (A: developer endpoint; B: bepow proxy)
    API->>API: verify / consume token
    API->>DB: store (MySQL) or forward
    API-->>U: response according to respond_with
```

## 10. State machine

```mermaid
stateDiagram-v2
    [*] --> invalid : invalid name / form
    [*] --> idle
    idle --> checking : trusted click
    checking --> success : token received
    checking --> error : failure (attempt < 3)
    error --> checking : retry
    checking --> locked : 3rd server failure / session expired
    error --> locked : session expired
    idle --> locked : session expired
    success --> locked : token expired
    locked --> idle : refresh allowed
    checking --> idle : cancelled
    success --> idle : reset()
```

Note: the 15 min hard lock stays `locked` after refresh (the server answers 423 with `retry_after`).

## 11. Validation modes A / B / C

| Mode | Who intercepts the submit | bepow role | Server validation |
|---|---|---|---|
| **A — `mode="ticket"` (default)** | Nobody | Hidden field + events only | The developer backend calls `check` (optional) then `redeem` after its own validations |
| **B — `mode="auto"`** | bepow | `preventDefault`, loading, POST the FormData to the proxy, response handling | The proxy performs `check` + `redeem` + submission strategy |
| **C — API `el.validate()`** | The developer | Calls `check` (non-consuming) before submitting | `redeem` at final submit time |

Two distinct server operations:

- `POST /rest/bepow/check`: verifies signature, expiry, unused state and `form_id` — **does not consume**. Rate-limited.
- `POST /rest/bepow/redeem`: atomically consumes (`UPDATE ... WHERE consumed_at IS NULL`) and records the form `payload_hash` SHA-256 (excluding the bepow field) → a token cannot be replayed with another payload.

**Mode C** is not a different security model; it is A + a preflight. Its only benefit is immediate feedback (SPA). It is exposed as a method: `await el.validate()` → `{ ok, code, expiresAt }`. If `check` consumed the token, C would break — hence the strict `check` / `redeem` split.

**Action constraint:** none in A and C. In B only, the component posts to the configured `endpoint`; the `action` may point to the proxy as a fallback, but that is not required. In mode B, native form validation (`form.reportValidity()`) runs before interception.

## 12. Flexible submission strategy

The proxy applies a **strategy configured per `form_id`** in the database, with no redeploy:

```
bepow_forms
  form_id, strategy ('store'|'forward'), target_url,
  forward_headers JSON, respond_with ('json'|'redirect'|'passthrough'),
  success_url, options JSON
```

- `store` → `INSERT bepow_submissions (created_at, form_id, payload JSON)`.
- `forward` → `fetch(target_url)` with the raw body (multipart preserved); the response is relayed, redirected or converted to JSON.
- `respond_with=json` is the default for auto mode (fetch cannot read a `Location` behind a manual redirect); the client navigates afterwards.
- No configuration? `.env` fallback, `store` default. (The POC uses the table; the fallback is a future extension.)
- If the developer backend is the same Bun server, it can import `check`/`redeem` directly instead of making an HTTP round trip.

## 13. Visitor identity, attempts and locks

| Client side (sent) | Server side (observed) |
|---|---|
| click timing, `mousemove` count/speed/variance, `touchstart`/`touchmove`, touch pressure, first-interaction delay | IP (hashed with a rotating salt), User-Agent, `Accept-Language`, `Sec-CH-UA*` headers |
| `screen`, `devicePixelRatio`, timezone, language, `hardwareConcurrency`, `deviceMemory`, UA-CH | `bepow_vid` cookie, HttpOnly/SameSite=Lax |

- `visitor_key = HMAC(secret, cookie id)`; `fingerprint_key = HMAC(secret, hashed IP + UA + language)`.
- **Cookie first-party = primary identity**; the server fingerprint is the **fallback lock key** when the cookie is cleared or blocked.
- Behavioral signals are **spoofable**: friction and correlation, never authentication.
- **Personal data:** security purpose, short retention, legal basis to be documented (legitimate interest). No cross-site tracking.
- **Sequence:** 3 `solve` failures → session burned **and** `visitor.lock_until = now + 15 min` immediately; reload/refresh → same lock (423 + `retry_after`), clearly displayed. Before 3 failures, a reload = new session, 3 fresh attempts.
- **Nuance:** only server-recorded failures (rejected solve) trigger the hard lock; network/timeout errors are displayed but do not lock.
- **Known gap:** reloading after 2 failures resets the counter. An optional rolling cap (e.g. 10 failures/hour/visitor) can close it.

## 14. Timer, UI states and accessibility

Accessibility scope is limited to `<be-pow>` itself. The host form, its fields, labels, validation messages and submit controls are the integrator's responsibility. Focus management stays inside the component and never moves focus into host form fields.

- SVG circle, `stroke-dashoffset = C × (1 − remaining/total)`, `m:ss` text, updated twice per second; CSS transitions disabled under `prefers-reduced-motion`.
- The countdown uses `exp - (Date.now() + serverOffset)`.
- **Before success:** circle = session expiry (5 min). At 0 → lock + **Refresh** button.
- **After success:** circle = token expiry (configurable TTL). At 0 → field removed, lock + Refresh.
- 15 min hard lock: red circle, message "Too many attempts — try again in 14:32", Refresh returns 423 while the lock is active.
- States: `idle → checking → success | error → … → locked`; `invalid` for `FORM_MISSING` / `INVALID_NAME`. `aria-live="polite"` on messages, not on every second.
- Events: `be:pow:success` and `be:pow:error` (`code`, `attemptsLeft`, `retryAfter`, `expiresAt`, `formId`). Mode B only: `be:pow:submitted` / `SUBMIT_FAILED`.
- The loading state exposes a dedicated class/phase for the future "worker" animation.

## 15. Mobile

- Unified Pointer Events (`pointerdown/move/up`) + `touchstart` for signals.
- No hover required; target ≥ 44×44; `touch-action: manipulation`; width 100%, `max-width`; `env(safe-area-inset-*)`.
- Wall-clock timer, not interval counting (background throttling).
- `prefers-reduced-motion` respected; the spinner is non-essential.
- Server-side adaptive difficulty: mobile/low power → tier 4, desktop → 5 (server decides; client hints are signals).
- iOS: do not rely on `deviceMemory`/UA-CH; use feature detection.

## 16. API

| Route | Caller | Purpose |
|---|---|---|
| `GET /rest/bepow/bepow.js` | browser | Unique script + signed boot, `no-store` |
| `POST /rest/bepow/session` | component | Refresh boot, checks the lock |
| `POST /rest/bepow/challenge` | component | `{ sid, form_id, signals }` → challenge |
| `POST /rest/bepow/solve` | component | `{ sid, challenge_id, nonce, duration_ms }` → `{ field:{name,value} }` |
| `POST /rest/bepow/check` | dev backend / `el.validate()` | **Non-consuming** verification |
| `POST /rest/bepow/redeem` | dev backend / proxy | Atomic consumption + `payload_hash` |
| `POST /rest/bepow` | mode B | Full form → proxy → strategy |

PoW: `hex(sha256(challenge + ":" + nonce))` must start with `difficulty` hex zeros. Default difficulty: 5 (≈ 1M hashes). Default TTLs: session 5 min, challenge 120 s, token 5 min, lock 15 min.

## 17. File tree

```
bepow/
├─ package.json                  # Bun scripts
├─ .env.example                  # BEPOW_* (MYSQL_URL, HMAC_SECRET, TTLs, LOCK_MS, DIFFICULTY)
├─ migrations/001_init.sql
├─ public/
│  ├─ bepow.css                  # component styles + animations + prefers-reduced-motion
│  └─ demo.html                  # mode A and mode B demo
├─ src/
│  ├─ client/
│  │  ├─ bepow.js                # <be-pow> custom element (vanilla, JSDoc)
│  │  ├─ view.js                 # light DOM + SVG timer + a11y
│  │  ├─ api.js                  # fetch with timeout/abort
│  │  ├─ signals.js              # click/move/touch + factors
│  │  ├─ solver.js               # Worker wrapper (cancel, timeout)
│  │  ├─ validation.js           # name regex, form lookup
│  │  ├─ constants.js
│  │  └─ sha256.js               # pure JS, shared worker/tests
│  ├─ worker/
│  │  └─ pow-worker.js           # nonce search loop (classic worker)
│  ├─ server/
│  │  ├─ index.js                # Bun.serve + small router
│  │  ├─ session.js              # signed boot, TTL, refresh
│  │  ├─ ticket.js               # HMAC issue/check/redeem, payload hash
│  │  ├─ visitor.js              # factors, visitor_key, 15 min locks
│  │  ├─ forms.js                # store/forward strategies
│  │  ├─ db.js                   # Bun.SQL (mysql://)
│  │  ├─ crypto.js               # HMAC, timingSafeEqual
│  │  └─ routes/                 # script, session, challenge, solve, check, redeem, submit
│  └─ shared/
│     └─ protocol.js             # shared error codes and constants
├─ docs/IDEA.md                  # this design document
└─ scripts/migrate.js
```

## 18. Bun build

```json
{
  "scripts": {
    "dev": "bun run build && bun --watch src/server/index.js",
    "build": "bun build src/client/bepow.js --outfile dist/bepow.js --target browser --format iife --minify && bun build src/worker/pow-worker.js --outfile dist/pow-worker.js --target browser --format iife --minify",
    "start": "bun run build && bun src/server/index.js",
    "migrate": "bun scripts/migrate.js"
  }
}
```

## 19. MySQL model

```sql
bepow_forms(form_id PK, strategy, target_url, forward_headers, respond_with, success_url, options)
bepow_sessions(id, form_id, visitor_key, expires_at, attempts, status, signals, created_at)
bepow_challenges(id, session_id, challenge, difficulty, expires_at, consumed_at, solver_token)
bepow_tickets(jti, session_id, form_id, challenge_id, payload_hash, consume_token, expires_at, consumed_at, created_at)
bepow_visitors(visitor_key PK, fingerprint_key, strikes, lock_until, signals, updated_at)
bepow_submissions(id, created_at, form_id, payload JSON)
```

`redeem`: `UPDATE bepow_tickets SET consumed_at = NOW() WHERE jti = ? AND consumed_at IS NULL` + `payload_hash` verification. Everything else is indexed by `session_id` / `visitor_key`.

## 20. Security and limits

- `isTrusted` filters naive JS bots; CDP produces trusted events → never rely on it alone.
- Difficulty, TTLs and rate limits are server-decided; `duration_ms` is telemetry, never proof.
- HMAC token, one-time, bound to `form_id` + `challenge_id`, `payload_hash`; constant-time comparison.
- The token does not replace a CSRF token; keep both.
- Random field name validated server-side; never inject through `innerHTML`.
- 3-attempt counter: server authoritative; the 15 min hard lock is carried by the visitor.
- v0 limits: one `be-pow` per form; without JavaScript the captcha does not work; anti-bot protection remains economic, not absolute.
- Forward mode consumes the token before the upstream call; production needs an outbox/transaction if loss is unacceptable.

## 21. v0 tests (planned, not written)

1. Unit tests: SHA-256, tokens (signature, expiry, replay, payload hash), locks, `name` validation, timer.
2. Server abuse tests: forged/expired/replayed token, different payload, unknown `form_id`, rate-limit excess.
3. Manual desktop + mobile checklist (states, timer, refresh, lock, auto mode).
4. No Playwright success suite (see §5).

## 22. Decisions applied in the POC

1. **Playwright excluded** from the v0 scope (unit tests + abuse tests + manual checklist later).
2. Dynamic script with **signed boot + pre-built core** (no JS encryption).
3. **15 min hard lock at the 3rd server failure**; reload shows the same lock.
4. Default **mode A**, opt-in mode B, C exposed as `el.validate()`.
5. Form strategy configured in **`bepow_forms`** (store/forward); no env fallback in the POC.
6. Timer: **session before success, token after success**.
7. Default HTTP port: **3100** (3000 is used by another local project).
