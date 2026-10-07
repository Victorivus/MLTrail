"""One-off import of the legacy SQLite database (docs/refactor/04-data.md, "Migration").

Rows are streamed from SQLite (opened read-only) with COPY into unlogged staging tables, then
transformed with SQL inside Postgres: natural keys are mapped to the new ids by joins, which
is far cheaper than doing it row by row in Python for 15 M timing points.

Everything runs in one transaction, so a failed run leaves the target untouched and a rerun
starts from scratch (`replace=True` empties the target tables first).

Legacy data quirks handled here:
- Times are text: "HH:MM:SS", "HHH:MM:SS" (100 h+), "DNF" for results. Negative timing-point
  times such as "-9:59:55" are a scraper sentinel for "no passage recorded" (minus the
  start's time of day) and are dropped.
- control_points.race_id is INTEGER while every other race_id is TEXT; it is compared as text.
- races.elevation_neg was loaded from elevation_pos; the race's descent is taken from its
  control points instead.
- features is not copied (it holds duplicated rows); segment_features is rebuilt from the
  timing points with the logic of src/database/load_features.py.
- Start times are local wall-clock times without a zone. They are stored as UTC with
  time_zone NULL, which the front end renders as-is (see races.time_zone).
"""

import json
import sqlite3
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import structlog
from sqlalchemy import Connection, text

log = structlog.get_logger(__name__)

# Order matters for TRUNCATE ... CASCADE readability only; CASCADE handles dependencies.
TARGET_TABLES = (
    "events",
    "races",
    "control_points",
    "results",
    "timing_points",
    "segment_features",
    "users",
    "user_results",
    "models",
)

# (staging table, columns, SQLite query). All values are staged as text and cast in SQL, so
# SQLite's loose typing (e.g. race ids stored as integers) can't break the COPY.
STAGES: tuple[tuple[str, tuple[str, ...], str], ...] = (
    ("events", ("event_id", "code", "name", "year", "country"), "SELECT * FROM events"),
    (
        "races",
        (
            "race_id",
            "event_id",
            "race_name",
            "distance",
            "elevation_pos",
            "elevation_neg",
            "departure_datetime",
            "cat_needs_backfill",
        ),
        "SELECT race_id, event_id, race_name, distance, elevation_pos, elevation_neg,"
        " departure_datetime, cat_needs_backfill FROM races",
    ),
    (
        "control_points",
        (
            "control_point_id",
            "event_id",
            "race_id",
            "code",
            "name",
            "distance",
            "elevation_pos",
            "elevation_neg",
        ),
        "SELECT * FROM control_points",
    ),
    (
        "results",
        (
            "race_id",
            "event_id",
            "position",
            "cat_position",
            "full_cat_position",
            "bib",
            "surname",
            "name",
            "sex_category",
            "full_category",
            "time",
        ),
        "SELECT * FROM results",
    ),
    (
        "timing_points",
        ("control_point_id", "race_id", "event_id", "bib", "time"),
        "SELECT control_point_id, race_id, event_id, bib, time FROM timing_points",
    ),
    (
        "users",
        ("user_id", "username", "email", "password_hash", "created_at", "last_login"),
        "SELECT * FROM users",
    ),
    (
        "user_results",
        ("user_id", "event_id", "race_id", "bib", "include_in_training", "added_at"),
        "SELECT * FROM user_results",
    ),
    (
        "models",
        (
            "model_id",
            "user_id",
            "status",
            "is_active",
            "algorithm",
            "feature_schema_version",
            "hyperparams",
            "metrics",
            "training_set",
            "library_versions",
            "artifact",
            "artifact_sha256",
            "artifact_format",
            "created_at",
        ),
        "SELECT * FROM models",
    ),
)

# Seconds from a legacy duration; NULL for anything that isn't [H]HH:MM:SS (e.g. "DNF").
SECONDS_SQL = """
CREATE OR REPLACE FUNCTION pg_temp.legacy_seconds(t text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN t ~ '^[0-9]{1,3}:[0-5][0-9]:[0-5][0-9]$'
    THEN split_part(t, ':', 1)::int * 3600 + split_part(t, ':', 2)::int * 60
         + split_part(t, ':', 3)::int
  END
$$;
"""

TRANSFORM_SQL = (
    """
INSERT INTO events (id, code, year, name, country)
OVERRIDING SYSTEM VALUE
SELECT event_id::bigint, code, year::smallint, name, nullif(country, '')
FROM stage_events
WHERE year ~ '^[0-9]{4}$'
""",
    """
INSERT INTO races (event_id, code, name, distance_km, elevation_gain_m, elevation_loss_m,
                   start_at, needs_category_backfill, imported_at)
SELECT r.event_id::bigint, r.race_id, coalesce(nullif(r.race_name, ''), r.race_id),
       nullif(r.distance, '')::numeric(7, 3),
       nullif(r.elevation_pos, '')::numeric::int,
       -- Legacy races.elevation_neg duplicates elevation_pos; trust the control points.
       coalesce(cp.loss, abs(nullif(r.elevation_neg, '')::numeric)::int),
       -- A few races (templiers 2016) store a time of day without a date: no start_at.
       CASE WHEN r.departure_datetime ~ '^[0-9-]{10}[ T][0-9:]{5,8}$'
         THEN r.departure_datetime::timestamp AT TIME ZONE 'UTC' END,
       coalesce(r.cat_needs_backfill, '0') <> '0',
       now()
FROM stage_races r
JOIN events e ON e.id = r.event_id::bigint
LEFT JOIN (
  SELECT event_id, race_id, max(abs(nullif(elevation_neg, '')::numeric))::int AS loss
  FROM stage_control_points GROUP BY event_id, race_id
) cp ON cp.event_id = r.event_id AND cp.race_id = r.race_id
""",
    """
INSERT INTO control_points (id, race_id, seq, code, name, distance_km,
                            elevation_gain_m, elevation_loss_m)
OVERRIDING SYSTEM VALUE
SELECT cp.control_point_id::bigint, r.id,
       row_number() OVER (PARTITION BY r.id ORDER BY cp.control_point_id::bigint),
       cp.code, nullif(cp.name, ''), nullif(cp.distance, '')::numeric(7, 3),
       nullif(cp.elevation_pos, '')::numeric::int,
       abs(nullif(cp.elevation_neg, '')::numeric)::int
FROM stage_control_points cp
JOIN races r ON r.event_id = cp.event_id::bigint AND r.code = cp.race_id
""",
    """
INSERT INTO results (race_id, bib, surname, name, sex, category, position, sex_position,
                     category_position, status, finish_seconds)
SELECT r.id, s.bib, nullif(s.surname, ''), nullif(s.name, ''), nullif(s.sex_category, ''),
       nullif(s.full_category, ''),
       nullif(s.position, '')::numeric::int, nullif(s.cat_position, '')::numeric::int,
       nullif(s.full_cat_position, '')::numeric::int,
       CASE
         WHEN pg_temp.legacy_seconds(s.time) IS NOT NULL THEN 'finished'
         WHEN upper(s.time) = 'DNF' THEN 'dnf'
         ELSE 'unknown'
       END::result_status,
       pg_temp.legacy_seconds(s.time)
FROM stage_results s
JOIN races r ON r.event_id = s.event_id::bigint AND r.code = s.race_id
""",
    """
INSERT INTO timing_points (result_id, control_point_id, elapsed_seconds)
SELECT res.id, cp.id, pg_temp.legacy_seconds(tp.time)
FROM stage_timing_points tp
JOIN control_points cp ON cp.id = tp.control_point_id::bigint
JOIN races r ON r.id = cp.race_id AND r.event_id = tp.event_id::bigint AND r.code = tp.race_id
JOIN results res ON res.race_id = r.id AND res.bib = tp.bib
WHERE pg_temp.legacy_seconds(tp.time) IS NOT NULL
""",
    """
INSERT INTO users (id, username, email, password_hash, created_at, last_login_at)
OVERRIDING SYSTEM VALUE
SELECT user_id::bigint, username, email, password_hash,
       coalesce(nullif(created_at, '')::timestamp AT TIME ZONE 'UTC', now()),
       nullif(last_login, '')::timestamp AT TIME ZONE 'UTC'
FROM stage_users
""",
    """
INSERT INTO user_results (user_id, result_id, include_in_training, added_at)
SELECT u.user_id::bigint, res.id, coalesce(u.include_in_training, '1') <> '0',
       coalesce(nullif(u.added_at, '')::timestamp AT TIME ZONE 'UTC', now())
FROM stage_user_results u
JOIN races r ON r.event_id = u.event_id::bigint AND r.code = u.race_id
JOIN results res ON res.race_id = r.id AND res.bib = u.bib
JOIN users ON users.id = u.user_id::bigint
""",
)

# Port of src/database/load_features.py: one row per recorded segment (seq = control point
# seq at the segment's end), plus a whole-race row (seq 0) for runners who reached the
# farthest control point. Descent keeps the legacy negative sign.
SEGMENT_FEATURES_SQL = """
WITH course AS (
  -- Race totals as window columns, not a join: a join on a materialized CTE loses its
  -- statistics and Postgres picks a nested loop over 15 M rows.
  SELECT id, race_id, seq, distance_km,
         elevation_gain_m AS pos_cumul, -elevation_loss_m AS neg_cumul,
         max(distance_km) OVER r AS dist_total,
         max(elevation_gain_m) OVER r AS pos_total,
         -max(elevation_loss_m) OVER r AS neg_total
  FROM control_points
  {race_filter}
  WINDOW r AS (PARTITION BY race_id)
),
points AS MATERIALIZED (
  SELECT tp.result_id, c.seq, c.distance_km, c.pos_cumul, c.neg_cumul,
         c.dist_total, c.pos_total, c.neg_total, tp.elapsed_seconds,
         lag(c.distance_km, 1, 0) OVER w AS prev_dist,
         lag(c.pos_cumul, 1, 0) OVER w AS prev_pos,
         lag(c.neg_cumul, 1, 0) OVER w AS prev_neg,
         lag(tp.elapsed_seconds, 1, 0) OVER w AS prev_seconds
  FROM timing_points tp
  JOIN course c ON c.id = tp.control_point_id
  WINDOW w AS (PARTITION BY tp.result_id ORDER BY c.seq)
),
segments AS (
  SELECT result_id, seq::smallint AS seq, dist_total, pos_total, neg_total,
         distance_km - prev_dist AS dist_segment, distance_km AS dist_cumul,
         pos_cumul - prev_pos AS pos_segment, pos_cumul,
         neg_cumul - prev_neg AS neg_segment, neg_cumul,
         elapsed_seconds - prev_seconds AS segment_seconds
  FROM points
  WHERE distance_km IS NOT NULL AND pos_cumul IS NOT NULL AND neg_cumul IS NOT NULL
),
-- The legacy whole-race time is the runner's latest passage anywhere on the course.
totals AS (
  SELECT result_id, 0::smallint AS seq, dist_total, pos_total, neg_total,
         dist_total AS dist_segment, dist_total AS dist_cumul,
         pos_total AS pos_segment, pos_total AS pos_cumul,
         neg_total AS neg_segment, neg_total AS neg_cumul,
         max(elapsed_seconds) AS segment_seconds
  FROM points
  GROUP BY result_id, dist_total, pos_total, neg_total
  HAVING bool_or(distance_km = dist_total)
)
INSERT INTO segment_features (result_id, seq, dist_total, elevation_pos_total,
  elevation_neg_total, dist_segment, dist_cumul, elevation_pos_segment, elevation_pos_cumul,
  elevation_neg_segment, elevation_neg_cumul, segment_seconds)
SELECT * FROM segments
-- No "segment" ends at the start line. (The legacy loader only dropped it when its time was
-- 0, which kept junk rows for wave starts; mltrail.domain.features skips it the same way.)
WHERE NOT (dist_cumul = 0 AND dist_segment = 0)
UNION ALL
SELECT * FROM totals
"""

# A race is coherent when every runner with a whole-race row has non-negative splits that
# add up to it. Incoherent races (garbled or out-of-order passages) are kept but flagged, so
# training can skip them.
COHERENCE_SQL = """
UPDATE races r SET is_coherent = c.ok
FROM (
  SELECT res.race_id,
         bool_and(s.total = s.parts AND s.min_split >= 0) AS ok
  FROM (
    SELECT result_id,
           max(segment_seconds) FILTER (WHERE seq = 0) AS total,
           sum(segment_seconds) FILTER (WHERE seq > 0) AS parts,
           min(segment_seconds) FILTER (WHERE seq > 0) AS min_split
    FROM segment_features GROUP BY result_id
    HAVING count(*) FILTER (WHERE seq = 0) = 1
  ) s
  JOIN results res ON res.id = s.result_id
  GROUP BY res.race_id
) c
WHERE c.race_id = r.id
"""


@dataclass
class Report:
    counts: dict[str, tuple[int, int]] = field(default_factory=dict)
    problems: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.problems

    def render(self) -> str:
        lines = ["table                 source      target"]
        lines += [f"{t:<18}{s:>10,}  {d:>10,}" for t, (s, d) in self.counts.items()]
        lines += [f"note: {n}" for n in self.notes]
        lines += [f"PROBLEM: {p}" for p in self.problems] or ["validation: OK"]
        return "\n".join(lines)


def open_readonly(path: Path) -> sqlite3.Connection:
    if not path.is_file():
        raise FileNotFoundError(path)
    return sqlite3.connect(f"file:{path}?mode=ro", uri=True)


def _as_text(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, bytes):
        return "\\x" + value.hex()  # bytea text input
    return str(value)


def _stage(
    conn: Connection,
    source: sqlite3.Connection,
    name: str,
    columns: Sequence[str],
    query: str,
    params: Sequence[Any] = (),
) -> int:
    conn.execute(text(f"DROP TABLE IF EXISTS stage_{name}"))
    conn.execute(
        text(f"CREATE TEMP TABLE stage_{name} ({', '.join(f'{c} text' for c in columns)})")
    )
    # Bypass SQLAlchemy for COPY: psycopg streams it without building statements.
    cursor = conn.connection.driver_connection.cursor()  # type: ignore[union-attr]
    rows = 0
    with cursor.copy(f"COPY stage_{name} ({', '.join(columns)}) FROM STDIN") as copy:
        for row in source.execute(query, params):
            copy.write_row([_as_text(v) for v in row])
            rows += 1
    if name in {"results", "timing_points", "control_points", "races", "user_results"}:
        conn.execute(text(f"ANALYZE stage_{name}"))
    log.info("staged", table=name, rows=rows)
    return rows


def _filtered(query: str, events: Sequence[int] | None) -> tuple[str, list[int]]:
    if not events:
        return query, []
    marks = ", ".join("?" * len(events))
    joiner = " AND " if " WHERE " in query else " WHERE "
    column = "event_id"
    return f"{query}{joiner}{column} IN ({marks})", list(events)


def _import_models(conn: Connection, source: sqlite3.Connection) -> int:
    """Legacy models reference training rows by (event_id, race_id, bib); map them to ids."""
    has_table = source.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'models'"
    ).fetchone()
    if not has_table:
        return 0
    columns = next(s for s in STAGES if s[0] == "models")[1]
    imported = 0
    for row in source.execute("SELECT * FROM models ORDER BY model_id"):
        legacy = dict(zip(columns, row, strict=True))
        triples = json.loads(legacy["training_set"] or "[]")
        result_ids = []
        for event_id, race_code, bib in triples:
            result_id = conn.scalar(
                text(
                    "SELECT res.id FROM results res JOIN races r ON r.id = res.race_id"
                    " WHERE r.event_id = :e AND r.code = :r AND res.bib = :b"
                ),
                {"e": event_id, "r": str(race_code), "b": str(bib)},
            )
            if result_id is not None:
                result_ids.append(result_id)
        user_exists = conn.scalar(
            text("SELECT 1 FROM users WHERE id = :u"), {"u": legacy["user_id"]}
        )
        if not user_exists:
            continue
        conn.execute(
            text(
                """
                INSERT INTO models (user_id, status, is_active, algorithm,
                  feature_schema_version, hyperparams, metrics, training_set, library_versions,
                  artifact, artifact_sha256, artifact_format, created_at, finished_at)
                VALUES (:user_id, CAST(:status AS model_status), :is_active, :algorithm,
                  :feature_schema_version, CAST(:hyperparams AS jsonb),
                  CAST(:metrics AS jsonb), CAST(:training_set AS jsonb),
                  CAST(:library_versions AS jsonb), :artifact, :artifact_sha256,
                  :artifact_format, CAST(:created_at AS timestamp) AT TIME ZONE 'UTC',
                  CAST(:created_at AS timestamp) AT TIME ZONE 'UTC')
                """
            ),
            {
                "user_id": legacy["user_id"],
                "status": legacy["status"],
                "is_active": bool(legacy["is_active"]),
                "algorithm": legacy["algorithm"],
                "feature_schema_version": legacy["feature_schema_version"],
                "hyperparams": legacy["hyperparams"],
                "metrics": legacy["metrics"],
                "training_set": json.dumps(result_ids),
                "library_versions": legacy["library_versions"],
                "artifact": legacy["artifact"],
                "artifact_sha256": legacy["artifact_sha256"],
                "artifact_format": legacy["artifact_format"],
                "created_at": legacy["created_at"],
            },
        )
        imported += 1
    return imported


def rebuild_segment_features(conn: Connection, race_ids: Iterable[int] | None = None) -> None:
    """Rebuild segment_features (and races.is_coherent) for some races, or all of them."""
    ids = list(race_ids) if race_ids is not None else None
    if ids is None:
        conn.execute(text("TRUNCATE segment_features"))
        conn.execute(text(SEGMENT_FEATURES_SQL.format(race_filter="")))
        conn.execute(text(COHERENCE_SQL))
        return
    conn.execute(
        text(
            "DELETE FROM segment_features sf USING results r"
            " WHERE r.id = sf.result_id AND r.race_id = ANY(:ids)"
        ),
        {"ids": ids},
    )
    conn.execute(
        text(SEGMENT_FEATURES_SQL.format(race_filter="WHERE race_id = ANY(:ids)")),
        {"ids": ids},
    )
    conn.execute(text(COHERENCE_SQL + " AND r.id = ANY(:ids)"), {"ids": ids})


def import_sqlite(
    conn: Connection,
    source: sqlite3.Connection,
    *,
    replace: bool = False,
    events: Sequence[int] | None = None,
    admins: Sequence[str] = (),
) -> Report:
    """Import everything (or only `events`, by legacy event id) and validate the result."""
    if replace:
        conn.execute(text(f"TRUNCATE {', '.join(TARGET_TABLES)} RESTART IDENTITY CASCADE"))
    else:
        non_empty = [
            t
            for t in TARGET_TABLES
            if conn.scalar(text(f"SELECT EXISTS (SELECT FROM {t})"))  # noqa: S608  constant names
        ]
        if non_empty:
            raise RuntimeError(
                f"Target tables are not empty ({', '.join(non_empty)}); use replace=True."
            )

    conn.execute(text(SECONDS_SQL))
    staged: dict[str, int] = {}
    for name, columns, query in STAGES:
        if name == "models":
            continue
        if name in {"events", "races", "control_points", "results", "timing_points"}:
            query, params = _filtered(query, events)
        else:
            params = []
        staged[name] = _stage(conn, source, name, columns, query, params)

    for statement in TRANSFORM_SQL:
        conn.execute(text(statement))
    log.info("loaded catalog and users")
    rebuild_segment_features(conn)
    log.info("rebuilt segment_features")
    models = _import_models(conn, source)
    if admins:
        conn.execute(
            text("UPDATE users SET role = 'admin' WHERE username = ANY(:names)"),
            {"names": list(admins)},
        )
    for table in ("events", "races", "control_points", "results", "users"):
        # New rows must not collide with the imported ids. Table names are constants.
        next_id = f"coalesce((SELECT max(id) FROM {table}), 0) + 1"  # noqa: S608
        conn.execute(
            text(f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), {next_id}, false)")
        )
    report = validate(conn, staged)
    report.counts["models"] = (models, conn.scalar(text("SELECT count(*) FROM models")) or 0)
    return report


def _count(conn: Connection, sql: str) -> int:
    return int(conn.scalar(text(sql)) or 0)


def validate(conn: Connection, staged: dict[str, int], sample: int = 1000) -> Report:
    report = Report()
    expectations = {
        # target table: (source rows, rows the source should produce, why they may differ)
        "events": _count(conn, "SELECT count(*) FROM stage_events WHERE year ~ '^[0-9]{4}$'"),
        "races": _count(
            conn,
            "SELECT count(*) FROM stage_races r JOIN events e ON e.id = r.event_id::bigint",
        ),
        "control_points": _count(
            conn,
            "SELECT count(*) FROM stage_control_points cp"
            " JOIN races r ON r.event_id = cp.event_id::bigint AND r.code = cp.race_id",
        ),
        "results": _count(
            conn,
            "SELECT count(*) FROM stage_results s"
            " JOIN races r ON r.event_id = s.event_id::bigint AND r.code = s.race_id",
        ),
        "timing_points": _count(
            conn,
            "SELECT count(*) FROM stage_timing_points"
            " WHERE pg_temp.legacy_seconds(time) IS NOT NULL",
        ),
        "users": staged["users"],
        "user_results": _count(
            conn,
            "SELECT count(*) FROM stage_user_results u"
            " JOIN races r ON r.event_id = u.event_id::bigint AND r.code = u.race_id"
            " JOIN results res ON res.race_id = r.id AND res.bib = u.bib",
        ),
    }
    for table, expected in expectations.items():
        actual = _count(conn, f"SELECT count(*) FROM {table}")  # noqa: S608  constant names
        report.counts[table] = (staged[table], actual)
        if actual != expected:
            report.problems.append(f"{table}: expected {expected:,} rows, found {actual:,}")
        skipped = staged[table] - expected
        if skipped:
            report.notes.append(f"{table}: {skipped:,} source rows skipped (see module docstring)")
    report.counts["segment_features"] = (0, _count(conn, "SELECT count(*) FROM segment_features"))

    mismatched_sums = _count(
        conn,
        """
        WITH source AS (
          SELECT event_id::bigint AS event_id, race_id AS code,
                 coalesce(sum(pg_temp.legacy_seconds(time)), 0) AS total
          FROM stage_results GROUP BY 1, 2
        ),
        target AS (
          SELECT r.event_id, r.code, coalesce(sum(res.finish_seconds), 0) AS total
          FROM races r LEFT JOIN results res ON res.race_id = r.id
          GROUP BY r.id
        )
        SELECT count(*) FROM target t
        LEFT JOIN source s USING (event_id, code)
        WHERE coalesce(s.total, 0) <> t.total
        """,
    )
    if mismatched_sums:
        report.problems.append(f"{mismatched_sums} races with a different sum of finish times")

    differing = conn.execute(
        text(
            """
            SELECT s.event_id, s.race_id, s.bib FROM (
              SELECT * FROM stage_results ORDER BY random() LIMIT :sample
            ) s
            JOIN races r ON r.event_id = s.event_id::bigint AND r.code = s.race_id
            LEFT JOIN results res ON res.race_id = r.id AND res.bib = s.bib
            WHERE res.id IS NULL
               OR res.surname IS DISTINCT FROM nullif(s.surname, '')
               OR res.name IS DISTINCT FROM nullif(s.name, '')
               OR res.sex IS DISTINCT FROM nullif(s.sex_category, '')
               OR res.category IS DISTINCT FROM nullif(s.full_category, '')
               OR res.position IS DISTINCT FROM nullif(s.position, '')::numeric::int
               OR res.finish_seconds IS DISTINCT FROM pg_temp.legacy_seconds(s.time)
            """
        ),
        {"sample": sample},
    ).all()
    if differing:
        report.problems.append(
            f"{len(differing)} of {sample} sampled results differ, e.g. {tuple(differing[0])}"
        )

    no_start = _count(
        conn,
        "SELECT count(*) FROM stage_races r JOIN events e ON e.id = r.event_id::bigint"
        " WHERE nullif(r.departure_datetime, '') IS NOT NULL"
        " AND r.departure_datetime !~ '^[0-9-]{10}[ T][0-9:]{5,8}$'",
    )
    if no_start:
        report.notes.append(f"races: {no_start} start times without a date were left empty")
    coherent = _count(conn, "SELECT count(*) FROM races WHERE is_coherent")
    flagged = _count(conn, "SELECT count(*) FROM races WHERE is_coherent IS NOT NULL")
    if flagged:
        report.notes.append(f"{coherent:,} of {flagged:,} races with splits are coherent")
    return report


def iter_legacy_event_ids(source: sqlite3.Connection, codes: Iterable[str]) -> Iterator[int]:
    """Legacy event ids for `code` or `code:year` selectors, for importing a subset."""
    for selector in codes:
        code, _, year = selector.partition(":")
        query = "SELECT event_id FROM events WHERE code = ?"
        params: list[str] = [code]
        if year:
            query += " AND year = ?"
            params.append(year)
        for (event_id,) in source.execute(query, params):
            yield int(event_id)
