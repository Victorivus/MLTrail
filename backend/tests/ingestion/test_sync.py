import re
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select, update
from sqlalchemy.orm import Session, sessionmaker

from mltrail.db.models import (
    Event,
    IngestionKind,
    IngestionRun,
    Race,
    Result,
    ResultStatus,
    RunStatus,
)
from mltrail.ingestion.context import JobContext
from mltrail.ingestion.livetrail import RaceSchedule
from mltrail.ingestion.sync import Decision, decide, skip_race, sync_catalog
from tests.ingestion.conftest import context_for, running_run
from tests.ingestion.fake_livetrail import FakeLiveTrail, fixture, make_client, standard_site

TODAY = date(2026, 10, 8)


def queued_imports(db: Session) -> list[dict[str, object]]:
    return [
        dict(p)
        for p in db.scalars(
            select(IngestionRun.params)
            .where(
                IngestionRun.kind == IngestionKind.IMPORT_RACE,
                IngestionRun.status == RunStatus.QUEUED,
            )
            .order_by(IngestionRun.id)
        )
    ]


def test_skipped_races() -> None:
    assert skip_race("maxirace", "Orientation Nocturne")
    assert skip_race("anything", "Course des Partenaires")
    assert not skip_race("utmb", "UTMB")


def test_sync_queues_the_races_of_new_editions(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    site = standard_site()
    run = running_run(db_session, IngestionKind.SYNC_CATALOG)
    ctx = context_for(factory, run)

    result = sync_catalog(make_client(site), ctx, today=TODAY)

    assert queued_imports(db_session) == [
        {"event_code": "transgrancanaria", "year": 2023, "race_code": "classic"},
        {"event_code": "transgrancanaria", "year": 2023, "race_code": "loops"},
    ]
    assert result == {"editions_new": 3, "races_queued": 2, "races_requeued": 0}
    assert ctx.counters == {
        "events": 3,
        "editions_new": 3,  # transgrancanaria 2022 and 2023, saintelyon 2021
        "editions_empty": 2,  # LiveTrail has no pages for two of them
        "races_skipped": 1,  # "Course des partenaires"
        "races_queued": 2,
    }
    # The edition is now known (named as LiveTrail does), so the next sync skips it.
    assert (
        db_session.scalar(
            select(Event.name).where(Event.code == "transgrancanaria", Event.year == 2023)
        )
        == "Transgrancanaria"
    )
    db_session.refresh(run)
    assert run.progress == 1.0


def test_sync_probes_the_current_year(db_session: Session, factory: sessionmaker[Session]) -> None:
    site = standard_site()
    site.add_edition("newtrail_2026", races=fixture("races.xml"), parcours=fixture("parcours.xml"))
    run = running_run(db_session, IngestionKind.SYNC_CATALOG)
    ctx = context_for(factory, run)

    sync_catalog(make_client(site), ctx, today=TODAY)

    assert ctx.counters["editions_probed_found"] == 1
    queued = {(p["event_code"], p["race_code"]) for p in queued_imports(db_session)}
    assert ("newtrail", "classic") in queued
    # The probe's race list is reused: newtrail 2026's passages page is fetched once.
    assert site.paths().count("/histo/newtrail_2026/passages.php") == 1


def test_a_second_sync_finds_nothing_new(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    site = standard_site()
    first = context_for(factory, running_run(db_session, IngestionKind.SYNC_CATALOG))
    sync_catalog(make_client(site), first, today=TODAY, probe_current_year=False)
    db_session.execute(
        update(IngestionRun)
        .where(IngestionRun.kind == IngestionKind.SYNC_CATALOG)
        .values(status=RunStatus.SUCCEEDED)
    )

    second = context_for(factory, running_run(db_session, IngestionKind.SYNC_CATALOG))
    result = sync_catalog(make_client(site), second, today=TODAY, probe_current_year=False)

    # The two empty editions are looked at again; the imported one isn't.
    assert result == {"editions_new": 2, "races_queued": 0, "races_requeued": 0}
    assert len(queued_imports(db_session)) == 2


def test_races_already_imported_are_not_queued(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    event = Event(code="transgrancanaria", year=2023, name="TGC")
    db_session.add(event)
    db_session.flush()
    db_session.add(Race(event_id=event.id, code="classic", name="Classic"))
    db_session.flush()
    site = standard_site()
    # Known editions are skipped altogether, as the legacy --update diff did.
    run = running_run(db_session, IngestionKind.SYNC_CATALOG)

    result = sync_catalog(
        make_client(site), context_for(factory, run), today=TODAY, probe_current_year=False
    )

    assert result["races_queued"] == 0
    assert "/histo/transgrancanaria_2023/parcours.php" not in site.paths()


# --- Re-checking known editions --------------------------------------------------------------

# Ultra Pirineu 2026: LiveTrail listed it a month ahead; the 100K ran on 3 October and the 21K
# was cancelled. The edition was imported empty before race day and never looked at again.
SUP = RaceSchedule(datetime(2026, 10, 3, 5, 30, tzinfo=UTC), launched=True, has_finishers=True)
CANCELLED = RaceSchedule(datetime(2026, 10, 4, 9, 30, tzinfo=UTC), False, has_finishers=False)
BEFORE = datetime(2026, 9, 1, tzinfo=UTC)
MONDAY = datetime(2026, 10, 5, 2, tzinfo=UTC)  # the weekly sync after race day
WEEK = timedelta(days=7)


@pytest.mark.parametrize(
    ("schedule", "results", "imported_at", "now", "expected"),
    [
        pytest.param(SUP, 0, BEFORE, MONDAY, Decision.REIMPORT, id="imported-empty-before-race"),
        pytest.param(SUP, 0, None, MONDAY, Decision.REIMPORT, id="never-imported"),
        pytest.param(
            SUP, 0, BEFORE, datetime(2026, 10, 3, 12, tzinfo=UTC), Decision.UPCOMING, id="racing"
        ),
        pytest.param(
            SUP,
            300,
            datetime(2026, 10, 3, 20, tzinfo=UTC),
            MONDAY,
            Decision.REIMPORT,
            id="partial-mid-race",
        ),
        pytest.param(SUP, 1010, MONDAY, MONDAY + WEEK, Decision.REIMPORT, id="final-week-later"),
        pytest.param(
            SUP, 1010, MONDAY + WEEK, MONDAY + 2 * WEEK, Decision.UP_TO_DATE, id="settled"
        ),
        pytest.param(
            SUP, 1010, MONDAY, MONDAY + timedelta(hours=2), Decision.UP_TO_DATE, id="same-day"
        ),
        pytest.param(
            SUP,
            0,
            datetime(2026, 12, 2, tzinfo=UTC),
            datetime(2026, 12, 9, tzinfo=UTC),
            Decision.REIMPORT,
            id="settled-but-empty-retried-weekly",
        ),
        pytest.param(
            SUP,
            0,
            datetime(2026, 12, 2, tzinfo=UTC),
            datetime(2026, 12, 4, tzinfo=UTC),
            Decision.UP_TO_DATE,
            id="settled-but-empty-not-before-a-week",
        ),
        pytest.param(
            CANCELLED, 0, BEFORE, MONDAY + 9 * WEEK, Decision.NOT_LAUNCHED, id="cancelled"
        ),
        pytest.param(
            RaceSchedule(SUP.planned_start, launched=False, has_finishers=True),
            0,
            BEFORE,
            MONDAY,
            Decision.REIMPORT,
            id="finishers-win-over-launched",
        ),
        pytest.param(None, 0, BEFORE, MONDAY, Decision.REIMPORT, id="undated-empty"),
        pytest.param(
            None, 0, MONDAY - timedelta(days=2), MONDAY, Decision.UP_TO_DATE, id="undated-recent"
        ),
        pytest.param(None, 50, BEFORE, MONDAY, Decision.UP_TO_DATE, id="undated-with-results"),
    ],
)
def test_decide(
    schedule: RaceSchedule | None,
    results: int,
    imported_at: datetime | None,
    now: datetime,
    expected: Decision,
) -> None:
    assert decide(schedule, results=results, imported_at=imported_at, now=now) is expected


def add_edition(db: Session, code: str, year: int, races: dict[str, datetime | None]) -> Event:
    event = Event(code=code, year=year, name=code.upper())
    db.add(event)
    db.flush()
    db.add_all(
        Race(event_id=event.id, code=race, name=race, imported_at=imported_at)
        for race, imported_at in races.items()
    )
    db.flush()
    return event


def test_sync_requeues_the_races_run_since_they_were_imported(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    event = add_edition(
        db_session, "ultrapirineu", 2026, {"sup": BEFORE, "mp": BEFORE, "mitjap": BEFORE}
    )
    # Two years back is outside the re-check window, empty or not.
    add_edition(db_session, "ultrapirineu", 2024, {"sup": BEFORE})
    site = ultrapirineu_site()
    ctx = context_for(factory, running_run(db_session, IngestionKind.SYNC_CATALOG))

    result = sync_catalog(make_client(site), ctx, now=MONDAY, probe_current_year=False)

    requeued = [
        (p["event_code"], p["year"], p["race_code"])
        for p in queued_imports(db_session)
        if p["event_code"] == "ultrapirineu"
    ]
    assert requeued == [("ultrapirineu", 2026, "mp"), ("ultrapirineu", 2026, "sup")]
    assert result["races_requeued"] == 2
    assert ctx.counters["editions_rechecked"] == 1
    assert ctx.counters["races_not_launched"] == 1  # the cancelled 21K
    schedule = {
        race.code: (race.planned_start_at, race.launched)
        for race in db_session.scalars(select(Race).where(Race.event_id == event.id))
    }
    assert schedule == {
        "sup": (datetime(2026, 10, 3, 5, 30, tzinfo=UTC), True),
        "mp": (datetime(2026, 10, 3, 8, 0, tzinfo=UTC), True),
        "mitjap": (datetime(2026, 10, 4, 9, 30, tzinfo=UTC), False),
    }
    assert "/histo/ultrapirineu_2024/" not in site.paths()
    # Every race we hold is still listed; the never-timed KV we don't hold says nothing.
    assert "races_withdrawn" not in ctx.counters
    assert "races_unlisted_with_finishers" not in ctx.counters


def test_settled_editions_are_not_rechecked(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    event = add_edition(db_session, "ultrapirineu", 2026, {"sup": MONDAY + WEEK})
    race = db_session.scalars(select(Race).where(Race.event_id == event.id)).one()
    race.planned_start_at = SUP.planned_start
    db_session.add(Result(race_id=race.id, bib="1106", status=ResultStatus.FINISHED))
    db_session.flush()
    site = standard_site()
    ctx = context_for(factory, running_run(db_session, IngestionKind.SYNC_CATALOG))

    result = sync_catalog(make_client(site), ctx, now=MONDAY + 2 * WEEK, probe_current_year=False)

    assert result["races_requeued"] == 0
    assert "editions_rechecked" not in ctx.counters
    assert "/histo/ultrapirineu_2026/" not in site.paths()


def test_a_second_sync_does_not_queue_the_same_races_twice(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    add_edition(db_session, "ultrapirineu", 2026, {"sup": BEFORE})
    site = standard_site()
    site.pages[("GET", "/histo/ultrapirineu_2026/")] = fixture("home_ultrapirineu_2026.xml")
    first = context_for(factory, running_run(db_session, IngestionKind.SYNC_CATALOG))
    sync_catalog(make_client(site), first, now=MONDAY, probe_current_year=False)
    db_session.execute(
        update(IngestionRun)
        .where(IngestionRun.kind == IngestionKind.SYNC_CATALOG)
        .values(status=RunStatus.SUCCEEDED)
    )

    second = context_for(factory, running_run(db_session, IngestionKind.SYNC_CATALOG))
    result = sync_catalog(make_client(site), second, now=MONDAY, probe_current_year=False)

    # The first sync's import is still queued: it isn't queued again.
    assert result["races_requeued"] == 0


# --- Races LiveTrail no longer lists ---------------------------------------------------------


def test_decide_leaves_unlisted_races_alone() -> None:
    # Even a race that would otherwise be re-imported at once.
    decision = decide(SUP, results=0, imported_at=None, now=MONDAY, listed=False)

    assert decision is Decision.WITHDRAWN


def ultrapirineu_site() -> FakeLiveTrail:
    """Ultra Pirineu 2026 as LiveTrail serves it after race day: the home page has four races,
    the race list three (the KV, never timed on LiveTrail, isn't in it)."""
    site = standard_site()
    site.pages[("GET", "/histo/ultrapirineu_2026/")] = fixture("home_ultrapirineu_2026.xml")
    site.pages[("GET", "/histo/ultrapirineu_2026/passages.php")] = fixture(
        "races_ultrapirineu_2026.xml"
    )
    return site


def withdrawn(db: Session, event: Event) -> dict[str, datetime | None]:
    db.expire_all()
    return {
        race.code: race.withdrawn_at
        for race in db.scalars(select(Race).where(Race.event_id == event.id))
    }


def requeued(db: Session) -> list[object]:
    """Queued imports of Ultra Pirineu races (the standard site has editions of its own)."""
    return [p["race_code"] for p in queued_imports(db) if p["event_code"] == "ultrapirineu"]


def sync_once(
    db: Session, factory: sessionmaker[Session], site: FakeLiveTrail, now: datetime = MONDAY
) -> tuple[JobContext, IngestionRun]:
    db.execute(
        update(IngestionRun)
        .where(IngestionRun.kind == IngestionKind.SYNC_CATALOG)
        .values(status=RunStatus.SUCCEEDED)
    )
    run = running_run(db, IngestionKind.SYNC_CATALOG)
    ctx = context_for(factory, run)
    sync_catalog(make_client(site), ctx, now=now, probe_current_year=False)
    db.refresh(run)
    return ctx, run


def test_races_livetrail_no_longer_lists_are_withdrawn(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    # Listed when the edition was first synced, gone from LiveTrail's list since.
    event = add_edition(
        db_session, "ultrapirineu", 2026, {"sup": BEFORE, "cromag": BEFORE, "erectus": None}
    )

    ctx, run = sync_once(db_session, factory, ultrapirineu_site())

    assert requeued(db_session) == ["sup"]
    assert ctx.counters["races_withdrawn"] == 2
    assert withdrawn(db_session, event) == {"sup": None, "cromag": MONDAY, "erectus": MONDAY}
    assert run.errors == [
        "ultrapirineu 2026: LiveTrail no longer lists race 'cromag';"
        " it won't be re-imported unless LiveTrail lists it again.",
        "ultrapirineu 2026: LiveTrail no longer lists race 'erectus';"
        " it won't be re-imported unless LiveTrail lists it again.",
    ]

    # The next sync neither queues them nor warns again, and keeps the first date.
    ctx, run = sync_once(db_session, factory, ultrapirineu_site(), now=MONDAY + WEEK)

    assert "races_withdrawn" not in ctx.counters
    assert run.errors == []
    assert withdrawn(db_session, event)["cromag"] == MONDAY
    assert requeued(db_session) == ["sup"]


def test_withdrawn_races_listed_again_are_rechecked(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    event = add_edition(db_session, "ultrapirineu", 2026, {"mp": BEFORE})
    db_session.execute(update(Race).values(withdrawn_at=BEFORE))

    ctx, _ = sync_once(db_session, factory, ultrapirineu_site())

    assert ctx.counters["races_relisted"] == 1
    assert withdrawn(db_session, event) == {"mp": None}
    assert requeued(db_session) == ["mp"]


def test_an_unreadable_race_list_changes_nothing(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    event = add_edition(db_session, "ultrapirineu", 2026, {"sup": BEFORE, "cromag": BEFORE})
    db_session.execute(update(Race).where(Race.code == "cromag").values(withdrawn_at=BEFORE))
    site = ultrapirineu_site()
    del site.pages[("GET", "/histo/ultrapirineu_2026/passages.php")]  # HTML home page instead

    ctx, _ = sync_once(db_session, factory, site)

    assert withdrawn(db_session, event) == {"sup": None, "cromag": BEFORE}
    assert requeued(db_session) == ["sup"]
    assert "races_withdrawn" not in ctx.counters


def test_unlisted_races_with_finishers_are_reported(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    add_edition(db_session, "ultrapirineu", 2026, {"sup": BEFORE})
    site = ultrapirineu_site()
    # The 42K has finishers on the home page but drops out of the race list.
    races = fixture("races_ultrapirineu_2026.xml")
    site.pages[("GET", "/histo/ultrapirineu_2026/passages.php")] = re.sub(
        rb'<c id="mp"[^>]*/>', b"", races
    )

    ctx, run = sync_once(db_session, factory, site)

    # The KV (no finishers) isn't listed either, but has nothing to import: no warning.
    assert ctx.counters["races_unlisted_with_finishers"] == 1
    assert run.errors == [
        "ultrapirineu 2026: race 'mp' has finishers on LiveTrail's home page but isn't in"
        " its race list, so it can't be imported."
    ]
