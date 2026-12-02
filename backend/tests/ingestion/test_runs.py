"""The ingestion queue and the job executor."""

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import Engine, delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from mltrail.db.models import Event, IngestionKind, IngestionRun, Race, RunStatus
from mltrail.domain.exceptions import Conflict
from mltrail.ingestion import runs
from mltrail.ingestion.jobs import execute
from tests.ingestion.conftest import running_run
from tests.ingestion.fake_livetrail import FakeLiveTrail, make_client, standard_site

IMPORT = {"event_code": "transgrancanaria", "year": 2023, "race_code": "classic"}


def queue(db: Session, kind: IngestionKind, params: dict[str, object]) -> IngestionRun:
    run, created = runs.enqueue(db, kind, params)
    assert created
    return run


# --- Queue -------------------------------------------------------------------------------


def test_the_same_job_is_queued_once(db_session: Session) -> None:
    first, created = runs.enqueue(db_session, IngestionKind.IMPORT_RACE, IMPORT)
    again, created_again = runs.enqueue(db_session, IngestionKind.IMPORT_RACE, dict(IMPORT))

    assert created and not created_again
    assert again.id == first.id
    other, created_other = runs.enqueue(
        db_session, IngestionKind.IMPORT_RACE, IMPORT | {"race_code": "loops"}
    )
    assert created_other and other.id != first.id


def test_a_finished_job_can_be_queued_again(db_session: Session) -> None:
    first = queue(db_session, IngestionKind.IMPORT_RACE, IMPORT)
    runs.finish(db_session, first.id, status=RunStatus.FAILED, error="boom")

    again, created = runs.enqueue(db_session, IngestionKind.IMPORT_RACE, IMPORT)

    assert created and again.id != first.id


def test_claim_takes_the_oldest_queued_run(db_session: Session) -> None:
    old = queue(db_session, IngestionKind.SYNC_CATALOG, {})
    queue(db_session, IngestionKind.IMPORT_RACE, IMPORT)

    claimed = runs.claim(db_session)

    assert claimed is not None and claimed.id == old.id
    assert claimed.status is RunStatus.RUNNING
    assert claimed.attempts == 1 and claimed.started_at is not None


def test_only_one_ingestion_job_runs_at_a_time(db_session: Session) -> None:
    queue(db_session, IngestionKind.SYNC_CATALOG, {})
    second = queue(db_session, IngestionKind.IMPORT_RACE, IMPORT)
    assert runs.claim(db_session) is not None

    assert runs.claim(db_session) is None
    assert runs.claim(db_session, second.id) is None


def test_the_database_refuses_a_second_running_job(db_session: Session) -> None:

    first = queue(db_session, IngestionKind.SYNC_CATALOG, {})
    second = queue(db_session, IngestionKind.IMPORT_RACE, IMPORT)
    db_session.execute(
        update(IngestionRun).where(IngestionRun.id == first.id).values(status="running")
    )

    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.execute(
            update(IngestionRun).where(IngestionRun.id == second.id).values(status="running")
        )


def test_cancelled_runs_are_never_claimed(db_session: Session) -> None:
    run = queue(db_session, IngestionKind.SYNC_CATALOG, {})
    runs.request_cancel(db_session, run)

    assert run.status is RunStatus.CANCELLED and run.finished_at is not None
    assert runs.claim(db_session) is None
    with pytest.raises(Conflict):
        runs.request_cancel(db_session, run)


def test_cancelling_a_running_job_asks_it_to_stop(db_session: Session) -> None:
    run = running_run(db_session, IngestionKind.SYNC_CATALOG)

    runs.request_cancel(db_session, run)

    assert run.status is RunStatus.RUNNING and run.cancel_requested


@pytest.fixture
def committed(engine: Engine) -> Iterator[sessionmaker[Session]]:
    """Real transactions, for tests across connections. Their rows are deleted after."""
    factory = sessionmaker(engine, expire_on_commit=False)
    yield factory
    with factory.begin() as db:
        db.execute(delete(IngestionRun))


def test_locked_runs_are_skipped(committed: sessionmaker[Session]) -> None:
    with committed.begin() as db:
        first = queue(db, IngestionKind.SYNC_CATALOG, {}).id
        second = queue(db, IngestionKind.IMPORT_RACE, IMPORT).id

    with committed() as holder, holder.begin():
        # Another worker is in the middle of claiming the oldest run.
        holder.execute(select(IngestionRun).where(IngestionRun.id == first).with_for_update())
        with committed.begin() as db:
            claimed = runs.claim(db)
            assert claimed is not None and claimed.id == second


def test_abandoned_runs_are_requeued_then_failed(db_session: Session) -> None:
    run = running_run(db_session, IngestionKind.SYNC_CATALOG)
    an_hour_ago = datetime.now(UTC) - timedelta(hours=1)
    db_session.execute(
        update(IngestionRun).where(IngestionRun.id == run.id).values(heartbeat_at=an_hour_ago)
    )

    assert runs.recover_abandoned(db_session) == 1
    db_session.refresh(run)
    assert run.status == RunStatus.QUEUED

    db_session.execute(
        update(IngestionRun)
        .where(IngestionRun.id == run.id)
        .values(status="running", heartbeat_at=an_hour_ago, attempts=runs.MAX_ATTEMPTS)
    )
    assert runs.recover_abandoned(db_session) == 1
    db_session.refresh(run)
    assert (run.status, bool(run.error)) == (RunStatus.FAILED, True)


def test_the_daily_sync_is_queued_once_a_day(db_session: Session) -> None:
    first = runs.schedule_daily_sync(db_session)

    assert first is not None and first.kind is IngestionKind.SYNC_CATALOG
    runs.finish(db_session, first.id, status=RunStatus.SUCCEEDED)
    assert runs.schedule_daily_sync(db_session) is None

    yesterday = datetime.now(UTC) - timedelta(hours=25)
    db_session.execute(
        update(IngestionRun).where(IngestionRun.id == first.id).values(created_at=yesterday)
    )
    assert runs.schedule_daily_sync(db_session) is not None


# --- Executor ----------------------------------------------------------------------------


def test_an_import_run_succeeds_and_queues_a_backfill(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    run = running_run(db_session, IngestionKind.IMPORT_RACE, IMPORT)

    status = execute(factory, make_client(standard_site()), run.id)

    assert status is RunStatus.SUCCEEDED
    db_session.refresh(run)
    assert run.status is RunStatus.SUCCEEDED and run.progress == 1.0
    assert run.result is not None and run.result["created"] is True
    assert run.counters == {
        "results": 5,
        "finishers": 3,
        "timing_points": 13,
        "backfill_queued": 1,
    }
    assert run.message == "Imported 5 results (3 finishers)"
    backfill = db_session.scalars(
        select(IngestionRun).where(IngestionRun.kind == IngestionKind.BACKFILL_CATEGORIES)
    ).one()
    assert backfill.params == {"race_id": run.result["race_id"]}


NO_RESULTS = b'<?xml version="1.0" encoding="UTF-8"?><d course="classic"></d>'
CLASSIC_RESULTS = ("POST", "/histo/transgrancanaria_2023/passages.php#classic")


@pytest.mark.parametrize(
    ("home", "warning"),
    [
        (
            None,
            "LiveTrail has no results for this race yet; the catalog sync will look again"
            " after race day.",
        ),
        (
            b'<d><e id="classic"><info dtdep="2024-02-24 06:00:00" launched="0" /></e></d>',
            "LiveTrail never started timing this race; it has no results.",
        ),
    ],
)
def test_an_empty_import_is_flagged_on_the_run(
    db_session: Session, factory: sessionmaker[Session], home: bytes | None, warning: str
) -> None:
    site = standard_site()
    site.pages[CLASSIC_RESULTS] = NO_RESULTS
    if home is not None:
        site.pages[("GET", "/histo/transgrancanaria_2023/")] = home
    run = running_run(db_session, IngestionKind.IMPORT_RACE, IMPORT)

    status = execute(factory, make_client(site), run.id)

    assert status is RunStatus.SUCCEEDED
    db_session.refresh(run)
    assert run.message == "Imported 0 results (0 finishers)"
    assert run.errors == [warning]


def test_a_failed_import_says_why(db_session: Session, factory: sessionmaker[Session]) -> None:
    run = running_run(db_session, IngestionKind.IMPORT_RACE, IMPORT | {"race_code": "nope"})

    status = execute(factory, make_client(standard_site()), run.id)

    assert status is RunStatus.FAILED
    db_session.refresh(run)
    assert run.error == "LiveTrail has no race 'nope' in transgrancanaria 2023."
    assert run.finished_at is not None


def test_importing_a_race_livetrail_stopped_listing_withdraws_it(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    # Listed (and imported, empty) when the edition was first synced; gone from the list since.
    event = Event(code="transgrancanaria", year=2023, name="TGC")
    db_session.add(event)
    db_session.flush()
    race = Race(event_id=event.id, code="cromag", name="Cromag")
    db_session.add(race)
    db_session.flush()
    run = running_run(db_session, IngestionKind.IMPORT_RACE, IMPORT | {"race_code": "cromag"})

    status = execute(factory, make_client(standard_site()), run.id)

    assert status is RunStatus.SUCCEEDED
    db_session.refresh(run)
    db_session.refresh(race)
    assert race.withdrawn_at is not None
    assert run.result == {"race_id": race.id, "withdrawn": True}
    assert run.message == "Skipped: LiveTrail no longer lists this race"
    assert run.errors == [
        "LiveTrail has no race 'cromag' in transgrancanaria 2023. It was listed before;"
        " it is marked withdrawn and kept as it was."
    ]


def test_bad_params_fail_the_run(db_session: Session, factory: sessionmaker[Session]) -> None:
    run = running_run(db_session, IngestionKind.IMPORT_RACE, {"event_code": "../x"})

    assert execute(factory, make_client(standard_site()), run.id) is RunStatus.FAILED
    db_session.refresh(run)
    assert run.error == "Invalid job parameters."


def test_an_unreachable_livetrail_fails_the_run(
    db_session: Session, factory: sessionmaker[Session]
) -> None:

    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down", request=request)

    site = FakeLiveTrail({("GET", "/histo/transgrancanaria_2023/passages.php"): down})
    run = running_run(db_session, IngestionKind.IMPORT_RACE, IMPORT)

    assert execute(factory, make_client(site), run.id) is RunStatus.FAILED
    db_session.refresh(run)
    assert run.error == "LiveTrail could not be reached."


def test_a_cancelled_run_ends_cancelled(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    run = running_run(db_session, IngestionKind.SYNC_CATALOG, {"probe_current_year": False})
    runs.request_cancel(db_session, run)

    assert execute(factory, make_client(standard_site()), run.id) is RunStatus.CANCELLED
    db_session.refresh(run)
    assert run.status is RunStatus.CANCELLED and run.finished_at is not None


def test_an_interrupted_run_goes_back_to_the_queue(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    run = running_run(db_session, IngestionKind.SYNC_CATALOG, {"probe_current_year": False})

    status = execute(factory, make_client(standard_site()), run.id, should_stop=lambda: True)

    assert status is RunStatus.QUEUED
    db_session.refresh(run)
    assert run.status is RunStatus.QUEUED and run.finished_at is None
