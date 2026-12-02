"""sync_catalog: find new LiveTrail editions and queue an import for each of their races.

Port of db_LiveTrail_loader's ``--update`` diff: editions LiveTrail lists that the database
doesn't have, plus the current-year probe for editions LiveTrail hasn't archived yet
(``probe_current_year_events``). The sync itself only lists races and courses; the imports
are separate runs, so one bad race never fails the sync.

LiveTrail lists an edition weeks before race day, so its races are often first imported
empty. The diff alone never looks at a known edition again, so the sync also re-checks
recent editions against LiveTrail's schedule (planned start, "launched", "has finishers")
and re-imports races that have been run since we last imported them (see ``decide``).

A re-check also reads the edition's current race list (passages.php): a race we hold that
LiveTrail no longer lists can't be imported, so it is marked withdrawn (``Race.withdrawn_at``)
and left alone, until LiveTrail lists it again.
"""

import enum
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta

import structlog
from sqlalchemy import exists, func, or_, select, update
from sqlalchemy.orm import Session

from mltrail.db.models import Event, IngestionKind, Race, Result, Source
from mltrail.domain.exceptions import ValidationFailed
from mltrail.ingestion import runs
from mltrail.ingestion.context import JobContext
from mltrail.ingestion.livetrail import (
    LiveTrailClient,
    RaceSchedule,
    check_event_code,
    check_race_code,
)
from mltrail.ingestion.races import upsert_event

log = structlog.get_logger(__name__)

# Shares of the progress bar: probing the current year, then new editions, then re-checks.
PROBE_SHARE = 0.3
NEW_SHARE = 0.4

# Re-checks (see ``decide``). Editions of this year and the previous one are re-checked.
RECHECK_YEARS = 1
# Results worth importing exist this long after the planned start...
FIRST_LOOK = timedelta(hours=12)
# ...and are final this long after it (late finishers, corrections, disqualifications).
SETTLED = timedelta(days=7)
# Never re-import a race imported less than this long ago (a sync run twice in a row).
MIN_GAP = timedelta(hours=20)
# How often a race that should have results but has none is tried again.
RETRY_EMPTY = timedelta(days=6)


class Decision(enum.StrEnum):
    REIMPORT = "reimport"
    UPCOMING = "upcoming"
    NOT_LAUNCHED = "not_launched"
    UP_TO_DATE = "up_to_date"
    WITHDRAWN = "withdrawn"


def decide(
    schedule: RaceSchedule | None,
    *,
    results: int,
    imported_at: datetime | None,
    now: datetime,
    listed: bool = True,
) -> Decision:
    """Whether to re-import a known race, given LiveTrail's schedule for it.

    0. LiveTrail no longer lists it (``listed``): importing it can only fail.
    1. LiveTrail never started timing it and reports no finishers: not run (cancelled, or
       not timed on LiveTrail). Nothing to fetch.
    2. Its planned start is less than FIRST_LOOK ago: not run yet.
    3. Our copy predates the race being SETTLED (imported before race day, or mid-race):
       re-import. A weekly sync does so the Monday after the race and once more a week later.
    4. Still empty although LiveTrail reports finishers: re-import, every RETRY_EMPTY.
    5. No planned start (old editions): fall back to re-trying empty races every RETRY_EMPTY.

    ``planned_start`` is wall-clock time stored as UTC, so it is off by the race's UTC
    offset; FIRST_LOOK and SETTLED are far wider than that.
    """

    def last_import_before(moment: datetime) -> bool:
        return imported_at is None or imported_at < moment

    if not listed:
        return Decision.WITHDRAWN
    if schedule is None or schedule.planned_start is None:
        if results == 0 and last_import_before(now - RETRY_EMPTY):
            return Decision.REIMPORT
        return Decision.UP_TO_DATE
    if schedule.launched is False and not schedule.has_finishers:
        return Decision.NOT_LAUNCHED
    start = schedule.planned_start
    if now < start + FIRST_LOOK:
        return Decision.UPCOMING
    if last_import_before(start + SETTLED) and last_import_before(now - MIN_GAP):
        return Decision.REIMPORT
    if results == 0 and schedule.has_finishers and last_import_before(now - RETRY_EMPTY):
        return Decision.REIMPORT
    return Decision.UP_TO_DATE


@dataclass(frozen=True)
class KnownRace:
    code: str
    results: int
    imported_at: datetime | None
    withdrawn_at: datetime | None = None


def skip_race(event: str, name: str) -> bool:
    """Races the legacy loader never imported: not timed trail races."""
    lowered = name.lower()
    return (event == "maxirace" and "orientation" in lowered) or lowered == "course des partenaires"


def _valid_event(code: str) -> bool:
    try:
        check_event_code(code)
    except ValidationFailed:
        return False
    return True


def known_editions(db: Session) -> set[tuple[str, int]]:
    return {
        (code, year)
        for code, year in db.execute(
            select(Event.code, Event.year).where(Event.source == Source.LIVETRAIL)
        )
    }


def sync_catalog(
    client: LiveTrailClient,
    ctx: JobContext,
    *,
    probe_current_year: bool = True,
    today: date | None = None,
    now: datetime | None = None,
) -> dict[str, int]:
    if now is None:
        now = datetime.combine(today, time(12), UTC) if today else datetime.now(UTC)
    today = today or now.date()
    events = {code: name for code, name in client.list_events().items() if _valid_event(code)}
    archived = client.list_event_years()
    ctx.count("events", len(events))
    with ctx.factory.begin() as db:
        have = known_editions(db)
    editions = {
        (code, year)
        for code in events
        for year in archived.get(code, [])
        if (code, year) not in have
    }

    listed: dict[tuple[str, int], dict[str, str]] = {}
    if probe_current_year:
        year = today.year
        candidates = [
            code
            for code in sorted(events)
            if year not in archived.get(code, []) and (code, year) not in have
        ]
        for k, code in enumerate(candidates, start=1):
            races = client.list_races(code, year)
            if races is not None:
                listed[(code, year)] = races
                editions.add((code, year))
                ctx.count("editions_probed_found")
            if k % 25 == 0 or k == len(candidates):
                ctx.checkpoint(
                    PROBE_SHARE * k / len(candidates),
                    f"Probed {k} of {len(candidates)} events for {year} editions",
                )

    new = sorted(editions)
    ctx.count("editions_new", len(new))
    for k, (code, year) in enumerate(new, start=1):
        races = listed.get((code, year)) or client.list_races(code, year)
        if not races:
            ctx.count("editions_empty")
        else:
            courses = client.control_points(code, year) or {}
            with ctx.factory.begin() as db:
                _queue_races(db, ctx, code, year, events[code], races, set(courses))
        ctx.checkpoint(
            PROBE_SHARE + NEW_SHARE * k / len(new),
            f"Checked {k} of {len(new)} new editions",
        )
    recheck_editions(client, ctx, now=now)
    log.info("catalog_synced", **ctx.counters)
    return {
        "editions_new": ctx.counters.get("editions_new", 0),
        "races_queued": ctx.counters.get("races_queued", 0),
        "races_requeued": ctx.counters.get("races_requeued", 0),
    }


def editions_to_recheck(db: Session, *, since_year: int) -> list[tuple[int, str, int]]:
    """Recent editions with a race that may lack results: empty, or (dated and) imported
    before it settled. ``(event id, code, year)``, oldest first."""
    empty = ~exists().where(Result.race_id == Race.id)
    unsettled = Race.planned_start_at.is_not(None) & or_(
        Race.imported_at.is_(None), Race.imported_at < Race.planned_start_at + SETTLED
    )
    rows = db.execute(
        select(Event.id, Event.code, Event.year)
        .join(Race, Race.event_id == Event.id)
        .where(
            Event.source == Source.LIVETRAIL,
            Race.source == Source.LIVETRAIL,
            Event.year >= since_year,
            or_(empty, unsettled),
        )
        .group_by(Event.id, Event.code, Event.year)
        .order_by(Event.year, Event.code)
    ).all()
    return [(event_id, code, year) for event_id, code, year in rows]


def _known_races(db: Session, event_id: int) -> Sequence[KnownRace]:
    results = (
        select(func.count()).where(Result.race_id == Race.id).correlate(Race).scalar_subquery()
    )
    rows = db.execute(
        select(Race.code, results, Race.imported_at, Race.withdrawn_at)
        .where(Race.event_id == event_id, Race.source == Source.LIVETRAIL)
        .order_by(Race.code)
    ).all()
    return [KnownRace(*row) for row in rows]


def _set_withdrawn(db: Session, event_id: int, race: str, withdrawn_at: datetime | None) -> None:
    db.execute(
        update(Race)
        .where(Race.event_id == event_id, Race.code == race)
        .values(withdrawn_at=withdrawn_at)
    )


def _track_listing(
    db: Session,
    ctx: JobContext,
    edition: tuple[int, str, int],
    race: KnownRace,
    listed: dict[str, str] | None,
    now: datetime,
) -> bool:
    """Whether LiveTrail still lists a known race, recording when that changes.

    ``listed`` is None when the race list couldn't be read: assume nothing changed then.
    """
    event_id, code, year = edition
    if listed is None:
        return race.withdrawn_at is None
    if race.code in listed:
        if race.withdrawn_at is not None:
            _set_withdrawn(db, event_id, race.code, None)
            ctx.count("races_relisted")
        return True
    if race.withdrawn_at is None:
        _set_withdrawn(db, event_id, race.code, now)
        ctx.count("races_withdrawn")
        ctx.warn(
            f"{code} {year}: LiveTrail no longer lists race {race.code[:40]!r};"
            " it won't be re-imported unless LiveTrail lists it again."
        )
    return False


def recheck_editions(client: LiveTrailClient, ctx: JobContext, *, now: datetime) -> None:
    """Refresh recent editions' schedules and queue the races run since we imported them.

    Two requests per edition: its home page (the schedule) and its race list. Not-launched
    races are only counted; races LiveTrail no longer lists are marked withdrawn.
    """
    with ctx.factory.begin() as db:
        editions = editions_to_recheck(db, since_year=now.year - RECHECK_YEARS)
    if editions:
        ctx.count("editions_rechecked", len(editions))
    for k, (event_id, code, year) in enumerate(editions, start=1):
        listed = client.list_races(code, year)
        schedule = client.schedule(code, year) or {}
        with ctx.factory.begin() as db:
            known = _known_races(db, event_id)
            _warn_unlisted_with_finishers(ctx, code, year, schedule, listed, known)
            for race in known:
                planned = schedule.get(race.code)
                if planned is not None:
                    db.execute(
                        update(Race)
                        .where(Race.event_id == event_id, Race.code == race.code)
                        .values(planned_start_at=planned.planned_start, launched=planned.launched)
                    )
                decision = decide(
                    planned,
                    results=race.results,
                    imported_at=race.imported_at,
                    now=now,
                    listed=_track_listing(db, ctx, (event_id, code, year), race, listed, now),
                )
                if decision is Decision.NOT_LAUNCHED:
                    ctx.count("races_not_launched")
                if decision is not Decision.REIMPORT:
                    continue
                _, created = runs.enqueue(
                    db,
                    IngestionKind.IMPORT_RACE,
                    {"event_code": code, "year": year, "race_code": race.code},
                    created_by=ctx.created_by,
                )
                if created:
                    ctx.count("races_requeued")
        ctx.checkpoint(
            PROBE_SHARE + NEW_SHARE + (1 - PROBE_SHARE - NEW_SHARE) * k / len(editions),
            f"Re-checked {k} of {len(editions)} recent editions",
        )
    if not editions:
        ctx.checkpoint(1.0, "No recent edition to re-check")


def _warn_unlisted_with_finishers(
    ctx: JobContext,
    code: str,
    year: int,
    schedule: dict[str, RaceSchedule],
    listed: dict[str, str] | None,
    known: Sequence[KnownRace],
) -> None:
    """Races on the home page that LiveTrail reports finishers for but doesn't list in
    passages.php: they can't be imported (``fetch_race`` reads that list), so say so rather
    than skip them silently. Races never run (``nit`` at ultrapirineu 2026) stay quiet."""
    if listed is None:
        return
    ours = {race.code for race in known}
    for race, planned in sorted(schedule.items()):
        if race not in listed and race not in ours and planned.has_finishers:
            ctx.count("races_unlisted_with_finishers")
            ctx.warn(
                f"{code} {year}: race {race[:40]!r} has finishers on LiveTrail's home page"
                " but isn't in its race list, so it can't be imported."
            )


def _queue_races(
    db: Session,
    ctx: JobContext,
    event: str,
    year: int,
    event_name: str,
    races: dict[str, str],
    with_course: set[str],
) -> None:
    # The edition is known from now on, even if none of its races can be imported.
    event_id = upsert_event(db, code=event, year=year, name=event_name)
    present = set(db.scalars(select(Race.code).where(Race.event_id == event_id)))
    for race, name in races.items():
        if race in present:
            continue
        if skip_race(event, name):
            ctx.count("races_skipped")
            continue
        if race not in with_course:
            ctx.count("races_without_course")
            continue
        try:
            check_race_code(race)
        except ValidationFailed:
            ctx.warn(f"{event} {year}: race code {race[:40]!r} is not importable.")
            continue
        _, created = runs.enqueue(
            db,
            IngestionKind.IMPORT_RACE,
            {"event_code": event, "year": year, "race_code": race},
            created_by=ctx.created_by,
        )
        if created:
            ctx.count("races_queued")
