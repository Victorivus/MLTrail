"""The worker's ingestion loop."""

import threading

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from mltrail.db.models import IngestionKind, IngestionRun, RunStatus
from mltrail.ingestion import runs
from mltrail.jobs.worker import IngestionRunner
from tests.ingestion.fake_livetrail import make_client, standard_site

IMPORT = {"event_code": "transgrancanaria", "year": 2023, "race_code": "classic"}


def test_the_worker_runs_queued_ingestion(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    run, _ = runs.enqueue(db_session, IngestionKind.IMPORT_RACE, IMPORT)
    runner = IngestionRunner(
        factory, make_client(standard_site()), stop=threading.Event(), threaded=False
    )

    assert runner.poll()

    db_session.refresh(run)
    assert run.status is RunStatus.SUCCEEDED
    # The backfill the import queued is next.
    assert runner.poll()
    assert not runner.poll()


def test_ingestion_runs_in_a_thread_of_its_own(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    runs.enqueue(db_session, IngestionKind.SYNC_CATALOG, {"probe_current_year": False})
    started = threading.Event()
    release = threading.Event()

    class SlowClient:
        def list_events(self) -> dict[str, str]:
            started.set()
            release.wait(5)
            return {}

        def list_event_years(self) -> dict[str, list[int]]:
            return {}

    runner = IngestionRunner(factory, SlowClient(), stop=threading.Event())  # type: ignore[arg-type]

    assert runner.poll()
    assert started.wait(5)
    # While the job waits on LiveTrail the worker carries on, and starts no second one.
    assert runner.busy and not runner.poll()
    release.set()
    runner.join(timeout=5)
    assert not runner.busy


def test_worker_upkeep_queues_the_daily_sync(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    stop = threading.Event()
    runner = IngestionRunner(factory, make_client(standard_site()), stop=stop, threaded=False)
    disabled = IngestionRunner(
        factory, make_client(standard_site()), stop=stop, daily_sync=False, threaded=False
    )

    disabled.upkeep(now=0)
    assert db_session.scalar(select(IngestionRun.id)) is None
    runner.upkeep(now=0)
    runner.upkeep(now=1)  # at most once a minute

    kinds = db_session.scalars(select(IngestionRun.kind)).all()
    assert kinds == [IngestionKind.SYNC_CATALOG]


def test_a_stopping_worker_starts_nothing(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    runs.enqueue(db_session, IngestionKind.SYNC_CATALOG, {})
    stop = threading.Event()
    stop.set()

    assert not IngestionRunner(factory, make_client(standard_site()), stop=stop).poll()
