# 04 — Data

## Why PostgreSQL

SQLite has served well as a single-user analysis store, but the web app
needs things it does badly or not at all:

- **Concurrent writers.** Ingestion writes for hours while users read and
  train. In SQLite, writers serialize and readers in `delete` journal mode
  get "database is locked". Postgres MVCC makes this a non-issue.
- **Name search.** Users find themselves by surname among 2.6 M results.
  `pg_trgm` + `unaccent` give fast, accent- and typo-tolerant search
  ("Müller" ≈ "muller", "Garcia" ≈ "García") with a GIN index.
- **Job queue.** `SELECT … FOR UPDATE SKIP LOCKED` (used by procrastinate)
  gives a reliable queue without Redis.
- **Migrations and types.** Alembic and real types (`timestamptz`,
  enums, `jsonb`, `bytea`, enforced foreign keys) replace the ad-hoc
  `ensure_*` helpers and text-encoded times.

SQLite remains fine for research notebooks: export snapshots from Postgres
when needed. Research code never connects to the production database.

## Schema principles

1. **Surrogate `bigint` keys** (`GENERATED ALWAYS AS IDENTITY`) everywhere,
   plus `UNIQUE` constraints on the natural keys from LiveTrail (for example
   `(event_id, code)` for races). Today's composite text keys and
   `race_id INTEGER` vs `TEXT` mismatch disappear.
2. **Durations are integer seconds.** Times like `27:41:05` stop being
   strings. Clock times are `timestamptz` (the race's time zone is stored on
   the race). Formatting is a presentation concern.
3. **Foreign keys are enforced** and point at unique columns.
4. **Derived tables are rebuilt per race, idempotently** (delete that race's
   rows and insert them again, in one transaction), never appended globally.
5. Every table has `created_at`; mutable tables have `updated_at`.

## Core tables

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- unaccent() is not IMMUTABLE, so it can't be indexed directly.
CREATE FUNCTION f_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

CREATE TABLE events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL,             -- LiveTrail code, e.g. 'utmb'
  year        smallint NOT NULL,
  name        text NOT NULL,
  country     text,
  UNIQUE (code, year)
);

CREATE TABLE races (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id            bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  code                text NOT NULL,     -- LiveTrail race id within the event
  name                text NOT NULL,
  distance_km         numeric(6,2),
  elevation_gain_m    integer,
  elevation_loss_m    integer,           -- positive number here; ML features keep their own sign convention
  start_at            timestamptz,
  time_zone           text,              -- IANA, e.g. 'Europe/Madrid'
  is_coherent         boolean,           -- sum of splits ≈ finish times (data-quality flag)
  needs_category_backfill boolean NOT NULL DEFAULT false,
  imported_at         timestamptz,
  UNIQUE (event_id, code)
);

CREATE TYPE result_status AS ENUM ('finished', 'dnf', 'dns', 'dsq', 'unknown');

CREATE TABLE results (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  race_id         bigint NOT NULL REFERENCES races(id) ON DELETE CASCADE,
  bib             text NOT NULL,
  surname         text,
  name            text,
  sex             text,
  category        text,
  position        integer,
  category_position integer,
  status          result_status NOT NULL DEFAULT 'unknown',
  finish_seconds  integer,
  wave_offset_seconds integer,           -- for wave starts ("real" times)
  UNIQUE (race_id, bib)
);
CREATE INDEX results_name_trgm ON results
  USING gin (f_unaccent(lower(coalesce(surname,'') || ' ' || coalesce(name,''))) gin_trgm_ops);

CREATE TABLE control_points (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  race_id         bigint NOT NULL REFERENCES races(id) ON DELETE CASCADE,
  seq             smallint NOT NULL,     -- order along the course
  code            text NOT NULL,
  name            text,
  distance_km     numeric(6,2),
  elevation_gain_m integer,              -- cumulative from start
  elevation_loss_m integer,
  UNIQUE (race_id, seq),
  UNIQUE (race_id, code)
);

CREATE TABLE timing_points (
  result_id        bigint NOT NULL REFERENCES results(id) ON DELETE CASCADE,
  control_point_id bigint NOT NULL REFERENCES control_points(id) ON DELETE CASCADE,
  elapsed_seconds  integer NOT NULL,
  is_interpolated  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (result_id, control_point_id)
);
CREATE INDEX timing_points_cp ON timing_points (control_point_id);

-- ML features: one row per (result, segment). Rebuilt per race by ingestion.
CREATE TABLE segment_features (
  result_id        bigint NOT NULL REFERENCES results(id) ON DELETE CASCADE,
  seq              smallint NOT NULL,    -- 0 = whole-race row, 1..n = segments
  -- Same names and sign convention as today's `features` (descent is negative).
  dist_total            real    NOT NULL,
  elevation_pos_total   integer NOT NULL,
  elevation_neg_total   integer NOT NULL,
  dist_segment          real    NOT NULL,
  dist_cumul            real    NOT NULL,
  elevation_pos_segment integer NOT NULL,
  elevation_pos_cumul   integer NOT NULL,
  elevation_neg_segment integer NOT NULL,
  elevation_neg_cumul   integer NOT NULL,
  segment_seconds       integer NOT NULL,
  PRIMARY KEY (result_id, seq)
);
```

## Users and app tables

```sql
CREATE TYPE user_role AS ENUM ('user', 'admin');

CREATE TABLE users (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username       citext NOT NULL UNIQUE,
  email          citext NOT NULL UNIQUE,
  password_hash  text NOT NULL,          -- argon2id; legacy bcrypt accepted and upgraded on login
  role           user_role NOT NULL DEFAULT 'user',
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_login_at  timestamptz
);

CREATE TABLE sessions (                    -- see 07
  id_hash        bytea PRIMARY KEY,        -- sha256 of the opaque cookie token
  user_id        bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  user_agent     text,
  ip             inet
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE invites (
  token_hash     bytea PRIMARY KEY,
  email          citext NOT NULL,
  created_by     bigint NOT NULL REFERENCES users(id),
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz
);

CREATE TABLE user_results (                -- "this result is mine"
  user_id             bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  result_id           bigint NOT NULL REFERENCES results(id) ON DELETE CASCADE,
  include_in_training boolean NOT NULL DEFAULT true,
  added_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, result_id)
);

CREATE TABLE courses (                     -- uploaded GPX courses (see 05)
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name             text NOT NULL,
  source_sha256    text NOT NULL,         -- of the uploaded file; dedupes re-uploads
  track            bytea NOT NULL,        -- zstd/gzip-compressed dense track (lat, lon, dist, ele_gpx, ele_dem)
  waypoints        jsonb NOT NULL DEFAULT '[]',
  dem_coverage     real,
  boundaries_km    real[] NOT NULL DEFAULT '{}',
  elevation_source text NOT NULL DEFAULT 'dem',
  smoothing_m      real NOT NULL DEFAULT 3,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, source_sha256)
);

CREATE TABLE audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  user_id     bigint REFERENCES users(id) ON DELETE SET NULL,
  action      text NOT NULL,               -- 'login.success', 'login.failure', 'model.train', 'invite.create', …
  ip          inet,
  details     jsonb
);
```

`models` is defined in 03. `citext` requires `CREATE EXTENSION citext`.

## Indexes and query budget

Every query the API runs must use an index. CI runs `EXPLAIN` on the
representative queries against a seeded database and fails on a sequential
scan of `results`, `timing_points` or `segment_features`. Target p95
latencies on the production data set:

| Query | Target |
|-------|--------|
| Name search (top 50) | < 100 ms |
| Race results with all timing points (≈ 2,500 runners × 20 points) | < 300 ms |
| Features for a user's selection (≤ 50 results) | < 50 ms |

For the full race table, return a columnar payload (one array per control
point) rather than 50,000 JSON objects, and enable compression in Caddy.

## Migration from SQLite (one-off)

A script (`backend/scripts/migrate_from_sqlite.py`) that is safe to rerun:

1. Opens SQLite **read-only** (`mode=ro`), never modifying the source.
2. Loads `events → races → control_points → results → timing_points` with
   `COPY` (psycopg 3) in batches, converting text times to seconds,
   normalizing `race_id` types, and mapping natural keys to new ids.
3. **Does not copy `features`.** It rebuilds `segment_features` from
   `timing_points` with the same SQL logic as `load_features.py`, ported and
   tested, which also removes the duplicated rows.
4. Copies users with their bcrypt hashes (upgraded to argon2id at next
   login) and `user_results` (remapped to `result_id`).
5. Computes `races.is_coherent`.
6. Validates: row counts per table (minus known duplicates), per-race sums
   of `finish_seconds`, and 1,000 randomly sampled results compared field
   by field. Prints a report and exits non-zero on mismatch.

Run it against a copy of `events.db`. Expected runtime: tens of minutes.

## Ingestion

The existing scraper and loaders move to `backend/src/mltrail/ingestion/`
and run **only as jobs** in the worker:

| Job | Trigger | Does |
|-----|---------|------|
| `sync_catalog` | Daily (periodic) | Discover new events/years and races on LiveTrail; enqueue `import_race` for new ones |
| `import_race(event_code, year, race_code)` | Catalog sync, admin action, or a user's "Import this race" | Fetch results, control points and passages; upsert in **one transaction per race**; rebuild that race's `segment_features`; compute `is_coherent`; flag category backfill |
| `backfill_categories(race_id)` | After import when flagged | Per-bib `coureur.php` lookups, resumable (progress stored per race, not parsed back from log files) |
| `vacuum_analyze` / `prune_models` | Nightly | Maintenance |

Rules for talking to LiveTrail:

- One shared rate limiter (start at 1 request/s overall) with the existing
  retry/backoff behaviour. Never scrape in a web request.
- Identify honestly: a descriptive `User-Agent` with a contact URL instead
  of the spoofed browser string, and respect the site's terms and
  `robots.txt`.
- Run state lives in an `ingestion_runs` table (job id, scope, counters,
  errors), not in `update.txt` / `parsed_races.txt` in the working directory.
- Admins see runs, progress and failures in an admin page (see 06).

Raw CSV downloads (`data/csv`) are no longer the source of truth. Keep them
as an optional archive on a volume for debugging.
