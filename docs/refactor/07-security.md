# 07 — Security

The app holds account credentials, users' claimed race history (tied to real
names), and code that runs ML artifacts. The baseline is **OWASP ASVS (current
version) level 2** for the areas listed here. Each item below is a requirement with a
test or a CI check, not a suggestion.

## Threat model (short)

| Asset | Threat | Main controls |
|-------|--------|---------------|
| Accounts | Credential stuffing, brute force | argon2id, rate limits, breached-password check, generic errors |
| Sessions | Theft through XSS, fixation, CSRF | HttpOnly `__Host-` cookie, rotation, CSP, CSRF token + `Origin` check |
| Other users' data | IDOR (changing ids in URLs) | Owner-scoped queries, 404 on foreign ids, tests per endpoint |
| Server | RCE through model deserialization; XML bombs in GPX; SSRF | skops/ONNX, no pickle; `defusedxml`; fixed outbound hosts |
| Availability | Training/ingestion starving the API | Worker isolation, concurrency caps, request limits |
| Data | Loss, leak through backups | Encrypted off-site backups, least-privilege database roles |

## Authentication

- **Accounts by invite only** (admin creates an invite; single-use token,
  72 h expiry, stored hashed). There is no public sign-up until abuse
  controls (CAPTCHA, email verification) are added.
- **Passwords**: minimum 12 characters, maximum 128, no composition rules,
  rejected if in a breached-password list (an offline top-N list, or the
  HIBP k-anonymity API). Hash with **argon2id** (`argon2-cffi`/`pwdlib`),
  at least the OWASP parameters (m = 19 MiB, t = 2, p = 1), tuned to
  ~100 ms on the server.
- **Legacy hashes**: the 4 existing bcrypt hashes verify with bcrypt and are
  replaced by argon2id on the next successful login.
- **Brute force**: 5 failures per (username, IP) per 15 min, then `429`
  with growing delays. A global per-IP ceiling. No permanent lockout, which
  would itself let anyone lock an account. Every attempt goes to
  `audit_log`.
- **Uniform failure**: the same message and similar timing for unknown user
  and wrong password (verify against a dummy hash when the user doesn't
  exist).
- `last_login_at` is written on success.
- **Later**: TOTP second factor for admins, and password reset by email
  once outbound email exists.

## Sessions

- An opaque random token (32 bytes from `secrets.token_urlsafe`) in a
  cookie named `__Host-session` with `Secure; HttpOnly; SameSite=Lax;
  Path=/`. The server stores only its SHA-256 (`sessions.id_hash`), so a
  database leak doesn't expose live sessions.
- **No JWTs and no tokens in `localStorage`.** Server-side sessions can be
  revoked instantly (logout, password change, deactivation).
- Lifetimes: 12 h idle and 24 h absolute by default; with "remember me",
  30 days idle and 90 days absolute. `last_seen_at` is refreshed at most
  once a minute.
- A new token is issued at login (no fixation) and on role changes.
  Logout deletes the row, clears the cookie, and the SPA clears its query
  cache; an E2E test checks that the next user on the same browser sees
  nothing from the previous one.
- **CSRF**: `SameSite=Lax` plus the double-submit pattern. The
  `__Host-csrf` cookie is readable by JS and must be echoed in
  `X-CSRF-Token` on unsafe methods. In addition, reject unsafe requests
  whose `Origin` isn't the app's origin.

## Authorization

- Two roles: `user` and `admin`. Role checks are FastAPI dependencies on
  routers (`Depends(require_admin)`), never `if` statements scattered in
  handlers.
- Object-level checks happen in the query (`WHERE user_id = :session_user`)
  so they can't be forgotten in a later step. A parametrised test for every
  `/api/me/*` and `/api/courses/*` endpoint confirms that user A gets `404`
  for user B's ids.
- Admin actions are audited with actor, target and before/after.

## Input handling

- Every request body is a Pydantic model with bounds (string lengths, list
  sizes, numeric ranges such as `0 < boundaries_km < course length`).
- **GPX uploads**: checked against the size limit before parsing;
  extension/content sniffing; parsed with **`defusedxml`** (the current
  `ai/gpx.py` uses `xml.etree`, which is exposed to entity-expansion
  attacks; fix this during the move); point count capped (e.g. 200k).
  The file is never written to disk under a user-supplied name.
- **SQL**: SQLAlchemy Core/ORM with bound parameters only. Dynamic
  identifiers come from allow-lists. Raw SQL is reviewed.
- **Outbound HTTP (SSRF)**: the server only contacts fixed hosts
  (LiveTrail, the terrain-tiles bucket). No URL ever comes from a request.
  Event, race and tile codes are validated against strict patterns before
  being placed into URLs or file paths.
- **Deserialization**: no `pickle`/`joblib.load` anywhere (CI greps for
  it). Models use skops with trusted types, or ONNX (03).

## HTTP hardening (set in Caddy, tested in CI)

```
Strict-Transport-Security: max-age=63072000; includeSubDomains
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob: https://tiles.openfreemap.org https://s3.amazonaws.com;
  connect-src 'self' https://tiles.openfreemap.org https://s3.amazonaws.com;
  worker-src 'self' blob:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
Cross-Origin-Opener-Policy: same-origin
```

(Adjust the tile hosts to the providers actually used. `style-src
'unsafe-inline'` is tolerated for chart and map libraries that set inline
styles; scripts stay strict.) No CORS: the SPA and API share an origin.

## Infrastructure

- Containers run as non-root with a read-only root filesystem (writable
  `tmpfs`/volumes only where needed) and `cap_drop: [ALL]`. No Docker socket
  is mounted anywhere.
- Only Caddy publishes ports (80/443). Postgres is on the internal network
  only.
- **Database roles**: `migrator` (DDL, used only by the migration step),
  `app` (DML on app tables; read-only on catalog tables), `worker` (DML on
  catalog, models, jobs). No superuser at runtime.
- **Secrets** come from Docker secrets or a root-only `.env` outside the
  repo. They are never baked into images, committed, or logged. Startup
  fails if `SESSION_SECRET` is shorter than 32 bytes.
- **Backups** are encrypted (e.g. `restic`/`age`) before leaving the host;
  restores are tested (08).

## Supply chain

- Lockfiles committed. Renovate (or Dependabot) PRs weekly, auto-merged for
  patch updates when CI is green.
- CI: `pip-audit`, `pnpm audit --prod`, Semgrep (or CodeQL), `gitleaks`,
  and a Trivy scan of the built images. High or critical findings fail the
  build unless explicitly waived with an expiry date.
- Base images pinned by digest and rebuilt weekly.

## Privacy

Race results are public data from LiveTrail, but combined with accounts
they become personal data.

- Collect only what's needed: username, email, password hash, claimed
  results, models, courses, security logs.
- Deleting an account cascades to sessions, claims, models and courses.
  Audit entries keep the action but drop the user reference.
- Logs never contain passwords, session/CSRF tokens, invite tokens or GPX
  contents. IPs are kept for 90 days for security purposes only.
- Document a contact for takedown requests from runners who want their
  results hidden, and support a `results.hidden` flag that excludes them
  from search.
