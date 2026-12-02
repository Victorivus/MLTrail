# 10 — Engineering guidelines

## Python (backend)

- Python ≥ 3.12 with full type hints; `mypy --strict` for new modules.
- `ruff` for lint and format (line length 100). Imports sorted by ruff.
- **Layering** (enforced with `import-linter`):
  `api → (ml, ingestion, jobs) → db → domain`. `domain` imports nothing from
  the app and does no I/O. Nothing imports `api`.
- **No module-level state** that depends on config or I/O. Settings,
  database sessions and HTTP clients are injected (FastAPI dependencies;
  explicit parameters in jobs).
- Use sync SQLAlchemy sessions in FastAPI (run in the threadpool) unless a
  route needs async. Never block the event loop in `async def` handlers.
- One `Session` per request/job, with commit/rollback at the boundary.
  Domain functions take plain data, not sessions.
- Errors: raise domain exceptions (`NotFound`, `Conflict`,
  `ValidationFailed`); a single exception handler maps them to RFC 9457
  responses. Never `except Exception: pass`. Log with context, then re-raise
  or convert.
- Keep docstrings short: why something exists or a non-obvious contract,
  not a restatement of the code.

## TypeScript (front end)

- `strict: true`, `noUncheckedIndexedAccess: true`; no `any` (use `unknown`
  and narrow).
- Organise by feature: `src/features/<area>/{api,components,hooks,routes}`.
  Shared UI lives in `src/components/ui` (shadcn).
- Data access only through the generated client and TanStack Query hooks
  (`useRaceResults(raceId)`); components never call `fetch` directly.
- Components are function components with props typed inline or exported
  as `XxxProps`. Avoid prop drilling deeper than two levels; use
  composition or context scoped to the feature.
- Durations, distances and paces are formatted through one `lib/format.ts`
  module (with tests), never inline.

## Database and migrations

- Every schema change is an Alembic migration with an `upgrade` and a
  `downgrade`. Autogenerate is a draft: read and edit it.
- Migrations are backward compatible with the previous release
  (expand → migrate → contract across releases).
- Long-running data migrations run as jobs, not inside `alembic upgrade`.
- New queries on large tables come with an index and an `EXPLAIN` check (04).
- Naming: tables are plural `snake_case`; indexes `<table>_<cols>[_<kind>]`.

## Testing

| Level | Tool | Scope | Speed |
|-------|------|-------|-------|
| Unit | pytest / Vitest | `domain`, formatters, pure hooks | ms; the bulk of tests |
| Integration | pytest + Postgres + httpx `TestClient` | Endpoints, queries, jobs, migrations | seconds |
| Contract | OpenAPI diff | API ↔ client | seconds |
| E2E | Playwright (+ axe) | Critical user journeys (06) | minutes |

- Tests are deterministic: no live network (use recorded fixtures for
  LiveTrail and synthetic tiles for DEM, as `tests/test_ai_dem.py` does), no
  sleeps, fixed seeds.
- Every bug fix starts with a failing test.
- Security tests from 07 (IDOR matrix, CSRF, rate limit, logout isolation)
  are part of the integration suite, not a one-off audit.

## Git and reviews

- Branches: `feat/…`, `fix/…`, `refactor/…`, `docs/…`; short-lived, off
  `main`.
- Commits follow Conventional Commits (`feat:`, `fix:`, `docs:`,
  `refactor:`, `test:`, `chore:`): an imperative subject of ≤ 72 characters
  and a body explaining *why*. No tool-attribution or co-author trailers.
- PRs are small (aim for < 400 changed lines excluding generated files),
  describe the change and how it was tested, and include screenshots for UI
  work.
- Significant or hard-to-reverse decisions get a short ADR in `docs/adr/`
  (context, decision, consequences). The documents in this folder are the
  initial set.

### Review checklist

- [ ] Authorization: is every new query scoped to the session user, or
      admin-gated?
- [ ] Input bounds validated; errors are user-safe.
- [ ] No new pickle/eval/shell/dynamic SQL; outbound hosts unchanged.
- [ ] Indexes for new queries; no N+1 (check the SQL log in tests).
- [ ] Loading, empty and error states designed; keyboard and screen-reader
      friendly.
- [ ] Tests cover the change, including the failure path.
- [ ] Docs/ADR updated if behaviour or architecture changed.

## Definition of done

A change is done when it is merged with green CI (lint, types, all tests,
security scans, bundle budget), deployed to prod and smoke-tested, observable
(errors reported, logs carry request/job ids), and documented where users or
maintainers need it.
