"""sync_catalog: find new LiveTrail editions and queue an import for each of their races.

Port of db_LiveTrail_loader's ``--update`` diff: editions LiveTrail lists that the database
doesn't have, plus the current-year probe for editions LiveTrail hasn't archived yet
(``probe_current_year_events``). The sync itself only lists races and courses; the imports
are separate runs, so one bad race never fails the sync.
"""

from datetime import date

import structlog
from sqlalchemy import select
from sqlalchemy.orm import Session

from mltrail.db.models import Event, IngestionKind, Race
from mltrail.domain.exceptions import ValidationFailed
from mltrail.ingestion import runs
from mltrail.ingestion.context import JobContext
from mltrail.ingestion.livetrail import (
    LiveTrailClient,
    check_event_code,
    check_race_code,
)
from mltrail.ingestion.races import upsert_event

log = structlog.get_logger(__name__)

# Share of the progress bar spent probing the current year.
PROBE_SHARE = 0.3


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
    return {(code, year) for code, year in db.execute(select(Event.code, Event.year))}


def sync_catalog(
    client: LiveTrailClient,
    ctx: JobContext,
    *,
    probe_current_year: bool = True,
    today: date | None = None,
) -> dict[str, int]:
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
        year = (today or date.today()).year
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
            PROBE_SHARE + (1 - PROBE_SHARE) * k / len(new),
            f"Checked {k} of {len(new)} new editions",
        )
    log.info("catalog_synced", **ctx.counters)
    return {
        "editions_new": ctx.counters.get("editions_new", 0),
        "races_queued": ctx.counters.get("races_queued", 0),
    }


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
