# 09 — Migration plan

The new app is built alongside the Streamlit one (in `backend/` and
`frontend/`) and replaces it in one cutover once it reaches parity. Each
phase ends in a merged, deployable state with its exit criteria met.
Sizes are relative (S ≈ days, M ≈ 1–2 weeks, L ≈ 2–3 weeks of focused work).

## Phase 0 — Stop the bleeding in Streamlit (S, optional but recommended)

The refactor takes weeks; the model bug hurts now. A small, forward-compatible
fix in the current app:

- A `models` table in SQLite with the columns from 03 that matter now
  (`user_id`, `status`, `is_active`, `hyperparams`, `metrics`,
  `training_set`, `library_versions`, `artifact` BLOB, `artifact_sha256`,
  `artifact_format`, timestamps). Training writes the user's artifact there
  (skops). Prediction loads the logged-in user's active model.
  `data/model.pkl` is no longer used.
- "Trained" is derived from the database, not `session_state`, so it
  survives refreshes and restarts.
- Logout clears the whole session state.
- `CREATE INDEX` on `features(event_id, race_id, bib)`,
  `results(surname)`, `events(code, year)`; `PRAGMA journal_mode=WAL`.
- Tests: two users train; each predicts with their own model; logout
  leaves no state behind.

The Phase 1 migration script copies this table into Postgres as-is.

## Phase 1 — Foundations (M)

- Repository layout from 02; uv/pnpm; `compose.dev.yaml`; `make dev`.
- Backend skeleton: settings, logging, health endpoints, SQLAlchemy models,
  Alembic baseline matching 04.
- Move the pure domain code (`results`, `gpx`, `dem`, feature definitions)
  into `mltrail.domain` with its existing tests. Switch to `defusedxml`.
- `migrate_from_sqlite.py` with its validation report.
- CI pipeline from 08 (lint, types, tests with Postgres, security scans).

**Exit**: the migration runs on a copy of the full `events.db` with a clean
validation report; CI is green; `make dev` works from a fresh clone.

## Phase 2 — Accounts and the app shell (M)

- Sessions, login/logout, CSRF, rate limits, audit log, invites, admin user
  management, password change, session list; bcrypt → argon2id upgrade.
- SPA shell: design tokens, light/dark themes, layout, login, home, settings,
  error and empty states, generated API client.
- Caddy with security headers; Playwright and axe in CI.

**Exit**: the security tests from 07 pass (IDOR matrix, CSRF, rate limit,
logout isolation); Lighthouse ≥ 90 on login and home.

## Phase 3 — Catalog and race results (L)

- Events/races browsing, race results table (virtualized), charts,
  objective, deep links (including redirects from the old Streamlit URLs),
  name search with trigram index.
- Server reads only from Postgres; no scraping in requests.

**Exit**: parity with the Race Results page (except predict); p95 latency
targets from 04 met on production data; table scroll at 60 fps on a
mid-range phone.

## Phase 4 — My results, training and prediction (L)

- Worker + procrastinate; `models` table; training job with progress,
  cancellation, timeout, retention; model page with history and rollback;
  race prediction.
- skops (or ONNX) serialization; no pickle anywhere (CI check).

**Exit**: per-user isolation is proven by tests (two users, concurrent
trainings, each predicts with their own model); training never degrades API
p95 by more than 20% while running; predictions match the Streamlit app's
for the same model and inputs (golden test).

## Phase 5 — Courses / GPX (M)

- Upload, saved courses, map + synced profile, segmentation tools,
  prediction with exports.

**Exit**: parity with the GPX page; DEM numbers identical to `ai.dem` for
the three reference courses (6474 / 6453 / 3960 m D+ at 3 m smoothing).

## Phase 6 — Ingestion as jobs (M)

- `sync_catalog`, `import_race`, `backfill_categories` as worker jobs with
  `ingestion_runs`; admin ingestion page; rate limiter; honest User-Agent;
  per-race idempotent rebuild of `segment_features`.

**Exit**: the daily sync runs unattended for 7 days with no manual action;
re-importing a race is idempotent (no duplicated rows, by test).

## Phase 7 — Cutover (S)

1. Announce a short maintenance window.
2. Stop the Streamlit app (or make it read-only), run the final
   `migrate_from_sqlite.py`, validate, deploy, run smoke tests.
3. Users log in again with their existing passwords; models from Phase 0
   carry over.
4. Keep the Streamlit image and the SQLite file for 2 weeks as a fallback,
   then remove `front/`, Streamlit and Altair dependencies, and archive the
   SQLite file.

## Phase 8 — Model quality (M, after cutover)

The backtest and the global model + per-user calibration experiment from 03.
Ship only if it wins on held-out races.

## Parity checklist

| Today | New | Phase |
|-------|-----|-------|
| Login (username/password) | Login with rate limiting, sessions, invites | 2 |
| Race picker (event → year → race), deep links | `/races`, `/races/:id`, old links redirected | 3 |
| Times: cumulative / time of day, real times for waves, interpolation marks | Results table display toggles | 3 |
| Paces table | Pace / normalised pace display | 3 |
| Control-point stats chart (PNG) | Interactive percentile-band chart | 3 |
| Objective → target splits and chart | Objective tab + pace card export | 3 |
| Surname search, "mine" checkbox, training toggle, open result | `/me/results` | 4 |
| Train / retrain / reset with progress | `/me/model` with history, rollback, cancel | 4 |
| Race prediction | Predict tab | 4 |
| GPX upload, DEM/GPX elevation, smoothing, splits (waypoints, click, even, manual), prediction | `/courses` with map, saved courses, exports | 5 |
| CLI loaders, backfill, resume script | Worker jobs + admin page (CLI kept as a thin wrapper) | 6 |
