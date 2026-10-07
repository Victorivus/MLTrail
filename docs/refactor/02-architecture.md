# 02 — Target architecture

## Shape of the system

```
                    ┌─────────────────────────────────────────────┐
 Browser ──HTTPS──▶ │ Caddy  (TLS, HTTP/2+3, compression, headers) │
                    └──────┬──────────────────────────┬───────────┘
                           │ /api/*                   │ everything else
                           ▼                          ▼
                 ┌───────────────────┐      static SPA bundle
                 │ api  (FastAPI,    │      (built once, immutable
                 │ uvicorn workers)  │       hashed assets)
                 └───┬───────────┬───┘
                     │ SQL       │ enqueue jobs
                     ▼           ▼
                 ┌─────────────────────┐        ┌──────────────────────┐
                 │ PostgreSQL          │◀──────▶│ worker               │
                 │ data, sessions,     │  jobs  │ training, ingestion, │
                 │ jobs, model blobs   │        │ scheduled tasks      │
                 └─────────────────────┘        └──────────┬───────────┘
                                                           │ HTTPS (outbound only)
                                                 LiveTrail · AWS Terrain Tiles
```

Four long-running processes, one Compose file: `caddy`, `api`, `worker`,
`db`. Only Caddy is exposed. The API never calls LiveTrail or trains a model
inside a request; anything slower than ~1 s is a job.

## Stack

| Layer | Choice | Alternatives considered |
|-------|--------|-------------------------|
| Language (server) | Python ≥ 3.12 | — (all domain code is Python) |
| Web framework | **FastAPI**, Pydantic v2, uvicorn | **Django + HTMX**: excellent security defaults, admin and migrations included, and a serious option. Rejected because the core screens are interaction-heavy (click-to-split profiles, maps, editable tables, live progress), which pushes HTMX toward lots of hand-written JS anyway. **Litestar**: comparable, smaller ecosystem. |
| ORM / migrations | SQLAlchemy 2.0 (typed, sync engine), Alembic | Raw `sqlite3` as today: no migrations, no pooling. SQLModel: thin layer, adds little. |
| Database | **PostgreSQL** (current major) with `pg_trgm`, `unaccent` | SQLite + WAL + indexes: workable for reads, but writers still serialize, no trigram search, no `SKIP LOCKED` queue, and ad-hoc migrations. See 04. |
| Jobs | **procrastinate** (Postgres-backed queue: retries, locks, periodic tasks) in a separate `worker` container | Celery/RQ/arq need Redis — one more stateful service for no benefit at this scale. If procrastinate is unsuitable, a `jobs` table with `SELECT … FOR UPDATE SKIP LOCKED` is ~150 lines. |
| Front end | **React + TypeScript, Vite**, built as a static SPA | **Next.js**: SSR/SEO not needed behind a login, and it adds a Node server in production. **SvelteKit**: lovely, but a smaller component ecosystem for tables/maps. Streamlit-like Python UIs (Reflex, NiceGUI): same "framework owns the UI" constraints we're leaving. |
| Routing / data | TanStack Router (typed routes, search params) + TanStack Query (caching, polling) | React Router: fine, less type-safe search params. |
| UI kit | Tailwind CSS + shadcn/ui (Radix primitives) | MUI/Mantine: heavier, harder to give a distinctive look. |
| Tables | TanStack Table (+ virtualisation for large result lists) | AG Grid: powerful, licence and weight. |
| Charts | Apache ECharts | Recharts/visx: weaker on large series and click/brush interactions. |
| Maps | MapLibre GL JS, OpenFreeMap vector base map, terrain/hillshade from the same AWS Terrain Tiles (`terrarium` encoding) used for D+ | Leaflet: raster only, no 3D terrain. Mapbox: paid and keyed. |
| API client | Generated from the OpenAPI schema (`openapi-typescript` + `openapi-fetch`) | Handwritten fetch calls drift from the API. |
| Packaging | **uv** (Python), **pnpm** (JS) | Poetry works but is slower; keep it if switching costs more than it saves. |
| Reverse proxy | **Caddy** (automatic Let's Encrypt, sane defaults) | nginx + certbot: more moving parts. |

Pin exact versions in lockfiles (`uv.lock`, `pnpm-lock.yaml`), not in this
document. Use the current stable release of each when implementation starts,
and let Renovate/Dependabot keep them current (see 08).

## Repository layout

```
backend/
  pyproject.toml          # uv-managed; runtime vs dev dependencies split
  alembic/                # migrations
  src/mltrail/
    api/                  # routers, request/response schemas, dependencies
    core/                 # settings, logging, security (hashing, sessions)
    db/                   # SQLAlchemy models, session factory
    domain/               # pure logic moved from src/: results, gpx, dem, features
    ml/                   # training, model registry, inference
    ingestion/            # LiveTrail scraper + loaders (moved from src/)
    jobs/                 # job definitions, periodic schedule, worker entrypoint
  tests/
frontend/
  package.json
  src/
    routes/  components/  features/<area>/  lib/api/  styles/
deploy/
  compose.yaml  compose.dev.yaml  Caddyfile
docs/refactor/            # this spec
```

`domain/` must not import FastAPI, SQLAlchemy or anything I/O-bound: it is
the code that moves over from `src/` with its tests, and stays unit-testable
in milliseconds. `api/` and `jobs/` are thin adapters around `domain/`,
`ml/` and `db/`.

## Key flows

**Race results.** `GET /api/races/{id}/results` reads the database (results,
control points, timing points). The browser draws the charts from JSON. No
scraping and no server-side PNGs. If a race isn't in the database yet, the UI
offers "Import from LiveTrail", which enqueues an ingestion job and shows its
progress.

**Training.** `POST /api/me/models` validates the selection, creates a
`models` row in `queued` state and enqueues `train_model(model_id)`. The
worker updates `progress`/`status` on the row; the UI polls
`GET /api/me/models/{id}` every 2 s (TanStack Query `refetchInterval`) until
it reaches a final state. On success the row stores the artifact and becomes
the user's active model, in one transaction.

**Prediction.** `POST /api/predictions` with either a race id or GPX segments
loads the caller's active model (cached in process by `(model_id, sha256)`),
predicts, and returns splits and the total. It completes in well under a
second, so it stays synchronous.

**GPX.** The GPX file is parsed and re-elevated on the server
(`domain.gpx`, `domain.dem`; DEM tiles cached on a volume). The API returns
the dense profile once. The browser handles segmentation locally and only
sends segment boundaries for prediction.

## Configuration

All settings come from the environment, validated at start-up by a
`pydantic-settings` class (fail fast on a missing or invalid value). Secrets
(`SESSION_SECRET`, database password) come from Docker secrets or a
root-only `.env` that is never committed. There must be no module-level
singletons that read config on import (today's `get_config()` in
`LiveTrailScraper`): pass settings in through dependency injection.
