import pytest
from sqlalchemy import Connection
from sqlalchemy.orm import Session, sessionmaker

from mltrail.db.models import IngestionKind, IngestionRun
from mltrail.ingestion import runs
from mltrail.ingestion.context import JobContext


@pytest.fixture
def factory(db_session: Session) -> sessionmaker[Session]:
    """Sessions for job code, on the test's connection: everything is rolled back after."""
    bind = db_session.bind
    assert isinstance(bind, Connection)
    return sessionmaker(bind=bind, join_transaction_mode="create_savepoint", expire_on_commit=False)


def running_run(
    db: Session, kind: IngestionKind, params: dict[str, object] | None = None
) -> IngestionRun:
    run, _ = runs.enqueue(db, kind, dict(params or {}))
    claimed = runs.claim(db, run.id)
    assert claimed is not None
    return claimed


def context_for(factory: sessionmaker[Session], run: IngestionRun, **kwargs: object) -> JobContext:
    return JobContext(factory, run.id, counters=run.counters, state=run.state, **kwargs)  # type: ignore[arg-type]
