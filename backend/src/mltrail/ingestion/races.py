"""import_race: one LiveTrail race into the catalog, idempotently, in one transaction.

Replaces db_LiveTrail_loader + CSV_to_DB_results + CSV_to_DB_timing_points for one race.
Everything LiveTrail serves is fetched first; the writes then happen in a single
transaction, so a failure leaves the race as it was. Re-importing upserts the same rows:
result ids survive (users' claims point at them), categories recovered by a backfill are
kept when LiveTrail still omits them, and timing points and segment features are rebuilt.
"""

from dataclasses import dataclass, field
from decimal import Decimal

import structlog
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from mltrail.db.models import ControlPoint, Event, Race, Result, Source, TimingPoint
from mltrail.ingestion.livetrail import (
    CoursePoint,
    LiveTrailClient,
    RaceSchedule,
    ResultRow,
    Start,
    check_event_code,
    check_race_code,
    check_year,
)
from mltrail.ingestion.sqlite_import import rebuild_segment_features
from mltrail.ingestion.transform import ImportFailed, RaceRecord, build_race

log = structlog.get_logger(__name__)

# Share of results without a category (nor a sex) above which a race needs a per-bib
# backfill. Legacy DEFAULT_EMPTY_CAT_THRESHOLD: catches the Spanish 2025+ cluster (15-30%)
# and events that never publish categories, not UTMB-style races (< 0.5%).
EMPTY_CATEGORY_THRESHOLD = 0.10
UPSERT_CHUNK = 2000


class RaceNotListed(ImportFailed):
    """The edition exists on LiveTrail but its race list doesn't have the race (any more)."""


@dataclass(frozen=True)
class FetchedRace:
    race_name: str
    course: list[CoursePoint]
    rows: list[ResultRow]
    start: Start | None
    schedule: RaceSchedule | None = None


@dataclass
class ImportOutcome:
    race_id: int
    created: bool
    results: int
    finishers: int
    timing_points: int
    needs_category_backfill: bool
    # The race crossed the threshold with this import: a backfill should be queued.
    flagged_now: bool
    warnings: list[str] = field(default_factory=list)
    # LiveTrail's word on whether the race was run (None: it doesn't say).
    launched: bool | None = None

    def counters(self) -> dict[str, int]:
        return {
            "results": self.results,
            "finishers": self.finishers,
            "timing_points": self.timing_points,
        }


def fetch_race(client: LiveTrailClient, event: str, year: int, race: str) -> FetchedRace:
    """Everything needed to import a race (5 requests)."""
    check_event_code(event)
    check_year(year)
    check_race_code(race)
    races = client.list_races(event, year)
    if races is None:
        raise ImportFailed(f"LiveTrail has no {event} {year}.")
    if race not in races:
        raise RaceNotListed(f"LiveTrail has no race {race!r} in {event} {year}.")
    courses = client.control_points(event, year) or {}
    course = courses.get(race)
    if not course:
        raise ImportFailed(f"LiveTrail has no course for {event} {year} {race}.")
    rows = client.results(event, year, race)
    if rows is None:
        raise ImportFailed(f"LiveTrail's results for {event} {year} {race} could not be read.")
    start = None
    # The official start is only on the runner cards; any runner's card has it.
    for row in rows[:3]:
        if row.bib.strip().isalnum():
            runner = client.runner(event, year, row.bib.strip())
            if runner is not None and runner.start is not None:
                start = runner.start
                break
    # Planned start and "was it run", from the home page: lets the sync come back after
    # race day when this import happens before it (and finds no results).
    schedule = (client.schedule(event, year) or {}).get(race)
    return FetchedRace(
        race_name=races[race], course=course, rows=rows, start=start, schedule=schedule
    )


def import_race(
    db: Session,
    client: LiveTrailClient,
    event: str,
    year: int,
    race: str,
    *,
    event_name: str | None = None,
) -> ImportOutcome:
    """Fetch then write. The caller owns the transaction (one per race)."""
    fetched = fetch_race(client, event, year, race)
    record = build_race(fetched.course, fetched.rows, fetched.start)
    if event_name is None:
        event_name = db.scalar(
            select(Event.name).where(
                Event.code == event, Event.year == year, Event.source == Source.LIVETRAIL
            )
        )
    if event_name is None:
        event_name = client.list_events().get(event, event)
    outcome = write_race(
        db,
        event_code=event,
        year=year,
        event_name=event_name,
        race_code=race,
        race_name=fetched.race_name,
        record=record,
        schedule=fetched.schedule,
    )
    log.info(
        "race_imported",
        event_code=event,
        year=year,
        race=race,
        race_id=outcome.race_id,
        results=outcome.results,
        created=outcome.created,
        launched=outcome.launched,
    )
    return outcome


def upsert_event(db: Session, *, code: str, year: int, name: str) -> int:
    event_id: int | None = db.scalar(
        insert(Event)
        .values(code=code, year=year, name=name)
        .on_conflict_do_update(index_elements=["code", "year"], set_={"name": name})
        .returning(Event.id)
    )
    if event_id is None:  # pragma: no cover - RETURNING always yields a row
        raise RuntimeError("upsert returned nothing")
    return event_id


def mark_withdrawn(db: Session, event: str, year: int, race: str) -> int | None:
    """Record that LiveTrail no longer lists a race we hold (keeping the first time it was
    seen gone). The race's id, or None if we don't hold it."""
    race_id: int | None = db.scalar(
        update(Race)
        .where(
            Race.code == race,
            Race.event_id
            == select(Event.id).where(Event.code == event, Event.year == year).scalar_subquery(),
        )
        .values(withdrawn_at=func.coalesce(Race.withdrawn_at, func.now()))
        .returning(Race.id)
    )
    return race_id


def _km(value: float) -> Decimal:
    return Decimal(str(round(value, 3)))


def _write_control_points(db: Session, race_id: int, points: list[CoursePoint]) -> list[int]:
    """Control point ids in course order. Kept (and updated) while the course is unchanged."""
    existing = db.execute(
        select(ControlPoint.id, ControlPoint.code)
        .where(ControlPoint.race_id == race_id)
        .order_by(ControlPoint.seq)
    ).all()
    if [code for _, code in existing] == [p.code for p in points]:
        for (cp_id, _), p in zip(existing, points, strict=True):
            db.execute(
                update(ControlPoint)
                .where(ControlPoint.id == cp_id)
                .values(
                    name=p.name,
                    distance_km=_km(p.distance_km),
                    elevation_gain_m=p.gain_m,
                    elevation_loss_m=abs(p.loss_m),
                )
            )
        return [cp_id for cp_id, _ in existing]
    # A changed course: its passages are re-imported below anyway.
    db.execute(delete(ControlPoint).where(ControlPoint.race_id == race_id))
    ids = db.scalars(
        insert(ControlPoint).returning(ControlPoint.id, sort_by_parameter_order=True),
        [
            {
                "race_id": race_id,
                "seq": seq,
                "code": p.code,
                "name": p.name,
                "distance_km": _km(p.distance_km),
                "elevation_gain_m": p.gain_m,
                "elevation_loss_m": abs(p.loss_m),
            }
            for seq, p in enumerate(points, start=1)
        ],
    ).all()
    return list(ids)


def write_race(
    db: Session,
    *,
    event_code: str,
    year: int,
    event_name: str,
    race_code: str,
    race_name: str,
    record: RaceRecord,
    schedule: RaceSchedule | None = None,
) -> ImportOutcome:
    event_id = upsert_event(db, code=event_code, year=year, name=event_name)
    last = record.points[-1]
    race_values = {
        "name": race_name or race_code,
        "distance_km": _km(last.distance_km),
        "elevation_gain_m": last.gain_m,
        "elevation_loss_m": max(abs(p.loss_m) for p in record.points),
        "start_at": record.start_at,
        "imported_at": func.now(),
        # LiveTrail lists it (fetch_race checked): no longer withdrawn, if it was.
        "withdrawn_at": None,
    }
    if schedule is not None:
        # Without a schedule (old editions), keep whatever an earlier sync stored.
        race_values["planned_start_at"] = schedule.planned_start
        race_values["launched"] = schedule.launched
    previously_flagged = db.scalar(
        select(Race.needs_category_backfill).where(
            Race.event_id == event_id, Race.code == race_code
        )
    )
    race_id = db.scalar(
        insert(Race)
        .values(event_id=event_id, code=race_code, **race_values)
        .on_conflict_do_update(index_elements=["event_id", "code"], set_=race_values)
        .returning(Race.id)
    )
    if race_id is None:  # pragma: no cover - RETURNING always yields a row
        raise RuntimeError("upsert returned nothing")
    cp_ids = _write_control_points(db, race_id, record.points)

    result_ids: dict[str, int] = {}
    if record.runners:
        rows = [
            {
                "race_id": race_id,
                "bib": r.bib,
                "surname": r.surname,
                "name": r.name,
                "category": r.category,
                "sex": r.sex,
                "position": r.position,
                "status": r.status,
                "finish_seconds": r.finish_seconds,
                "wave_offset_seconds": r.wave_offset_seconds,
            }
            for r in record.runners
        ]
        # In chunks: Postgres takes at most 65,535 parameters per statement.
        for first in range(0, len(rows), UPSERT_CHUNK):
            statement = insert(Result).values(rows[first : first + UPSERT_CHUNK])
            # A backfill may have recovered categories LiveTrail still omits: keep them.
            statement = statement.on_conflict_do_update(
                index_elements=["race_id", "bib"],
                set_={
                    "surname": statement.excluded.surname,
                    "name": statement.excluded.name,
                    "category": func.coalesce(statement.excluded.category, Result.category),
                    "sex": func.coalesce(statement.excluded.sex, Result.sex),
                    "position": statement.excluded.position,
                    "status": statement.excluded.status,
                    "finish_seconds": statement.excluded.finish_seconds,
                    "wave_offset_seconds": statement.excluded.wave_offset_seconds,
                },
            )
            returned = db.execute(statement.returning(Result.bib, Result.id))
            result_ids.update((bib, result_id) for bib, result_id in returned)
    db.execute(delete(Result).where(Result.race_id == race_id, Result.bib.not_in(list(result_ids))))

    db.execute(
        delete(TimingPoint).where(
            TimingPoint.result_id.in_(select(Result.id).where(Result.race_id == race_id))
        )
    )
    passages = [
        {"result_id": result_ids[r.bib], "control_point_id": cp_id, "elapsed_seconds": e}
        for r in record.runners
        for cp_id, e in zip(cp_ids, r.elapsed, strict=True)
        if e is not None
    ]
    if passages:
        db.execute(insert(TimingPoint), passages)

    recompute_rankings(db, race_id)
    total, empty = db.execute(
        select(
            func.count(),
            func.count().filter(Result.category.is_(None), Result.sex.is_(None)),
        ).where(Result.race_id == race_id)
    ).one()
    needs_backfill = bool(previously_flagged) or (
        total > 0 and empty / total >= EMPTY_CATEGORY_THRESHOLD
    )
    db.execute(
        update(Race).where(Race.id == race_id).values(needs_category_backfill=needs_backfill)
    )
    db.flush()
    rebuild_segment_features(db.connection(), [race_id])
    return ImportOutcome(
        race_id=race_id,
        created=previously_flagged is None,
        results=len(record.runners),
        finishers=sum(r.finish_seconds is not None for r in record.runners),
        timing_points=len(passages),
        needs_category_backfill=needs_backfill,
        flagged_now=needs_backfill and not previously_flagged,
        warnings=list(record.warnings),
        launched=schedule.launched if schedule is not None else None,
    )


RANKINGS_SQL = """
UPDATE results r
SET sex_position = ranked.sex_rank, category_position = ranked.category_rank
FROM (
  SELECT res.id,
         CASE WHEN f.id IS NOT NULL AND res.sex IS NOT NULL THEN
           rank() OVER (PARTITION BY f.id IS NOT NULL, res.sex ORDER BY res.finish_seconds)
         END AS sex_rank,
         CASE WHEN f.id IS NOT NULL AND res.category IS NOT NULL THEN
           rank() OVER (PARTITION BY f.id IS NOT NULL, res.category ORDER BY res.finish_seconds)
         END AS category_rank
  FROM results res
  LEFT JOIN results f ON f.id = res.id AND f.status = 'finished'
                     AND f.finish_seconds IS NOT NULL
  WHERE res.race_id = :race_id
) ranked
WHERE r.id = ranked.id
"""


def recompute_rankings(db: Session, race_id: int) -> None:
    """Sex and category positions among finishers, by finish time (legacy
    ``compute_category_rankings``, for one race). Non-finishers get none."""
    db.execute(text(RANKINGS_SQL), {"race_id": race_id})
