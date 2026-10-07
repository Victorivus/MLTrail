"""The ingestion queue: ``ingestion_runs`` rows, claimed by the worker with SKIP LOCKED.

Replaces the legacy run-state files (update.txt, parsed_races.txt, backfill.log). A partial
unique index allows one running ingestion job at a time across all workers, and another
keeps the same job from being queued twice.
"""

from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import exists, func, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from mltrail.db.models import IngestionKind, IngestionRun, RunStatus
from mltrail.domain.exceptions import Conflict, NotFound

IN_FLIGHT = (RunStatus.QUEUED, RunStatus.RUNNING)
IN_FLIGHT_SQL = "status IN ('queued', 'running')"
# Kept per run; the admin page shows them, the logs have everything.
MAX_ERRORS = 50
# A running job writes a heartbeat with every progress report (at least once a minute).
ABANDONED_AFTER = timedelta(minutes=10)
MAX_ATTEMPTS = 3
DAILY_SYNC_EVERY = timedelta(hours=24)
# Serialises the "is a daily sync due?" check between worker processes.
_DAILY_SYNC_LOCK = 7_310_001


def enqueue(
    db: Session,
    kind: IngestionKind,
    params: dict[str, Any],
    *,
    created_by: int | None = None,
) -> tuple[IngestionRun, bool]:
    """Queue a job, or return the identical one already queued or running (and False)."""
    for _ in range(3):
        new_id = db.scalar(
            insert(IngestionRun)
            .values(kind=kind, params=params, created_by=created_by)
            .on_conflict_do_nothing(
                index_elements=["kind", "params"], index_where=text(IN_FLIGHT_SQL)
            )
            .returning(IngestionRun.id)
        )
        if new_id is not None:
            run = db.get(IngestionRun, new_id)
            if run is None:  # pragma: no cover
                raise RuntimeError("inserted run vanished")
            return run, True
        existing = db.scalar(
            select(IngestionRun).where(
                IngestionRun.kind == kind,
                IngestionRun.params == params,
                IngestionRun.status.in_(IN_FLIGHT),
            )
        )
        if existing is not None:
            return existing, False
        # It finished between the two statements: try again.
    raise Conflict("This job is being queued by someone else; try again.")


def get(db: Session, run_id: int) -> IngestionRun:
    run = db.get(IngestionRun, run_id)
    if run is None:
        raise NotFound("No such ingestion run.")
    return run


def list_runs(
    db: Session, *, limit: int = 100, before_id: int | None = None
) -> Sequence[IngestionRun]:
    """Newest first (ids grow with creation time)."""
    statement = select(IngestionRun).order_by(IngestionRun.id.desc()).limit(limit)
    if before_id is not None:
        statement = statement.where(IngestionRun.id < before_id)
    return db.scalars(statement).all()


def request_cancel(db: Session, run: IngestionRun) -> None:
    """A queued run is cancelled at once; a running one stops at its next checkpoint."""
    if run.status is RunStatus.QUEUED:
        run.status = RunStatus.CANCELLED
        run.finished_at = func.now()
        run.message = "Cancelled before it started"
    elif run.status is RunStatus.RUNNING:
        run.cancel_requested = True
    else:
        raise Conflict("This run has already finished.")
    db.flush()
    db.refresh(run)


# --- Worker side ---------------------------------------------------------------------------


def claim(db: Session, run_id: int | None = None) -> IngestionRun | None:
    """Mark the oldest queued run (or ``run_id``) running and return it.

    None when the queue is empty, or another ingestion job is running somewhere: LiveTrail
    gets one job at a time.
    """
    running = db.scalar(select(exists().where(IngestionRun.status == RunStatus.RUNNING)))
    if running:
        return None
    statement = (
        select(IngestionRun)
        .where(IngestionRun.status == RunStatus.QUEUED)
        .order_by(IngestionRun.created_at, IngestionRun.id)
        .with_for_update(skip_locked=True)
        .limit(1)
    )
    if run_id is not None:
        statement = statement.where(IngestionRun.id == run_id)
    run = db.scalar(statement)
    if run is None:
        return None
    try:
        # Two workers that both saw nothing running: the unique index lets one through.
        with db.begin_nested():
            db.execute(
                update(IngestionRun)
                .where(IngestionRun.id == run.id)
                .values(
                    status=RunStatus.RUNNING,
                    started_at=func.now(),
                    heartbeat_at=func.now(),
                    attempts=IngestionRun.attempts + 1,
                    message="Starting",
                )
            )
    except IntegrityError:
        return None
    db.refresh(run)
    return run


def checkpoint(
    db: Session,
    run_id: int,
    *,
    progress: float | None,
    message: str | None,
    counters: dict[str, int],
    new_errors: Sequence[str] = (),
    state: dict[str, Any] | None = None,
) -> bool:
    """Record progress and a heartbeat; return True if cancellation was requested."""
    run = db.get(IngestionRun, run_id, with_for_update=True)
    if run is None:
        return True
    run.progress = None if progress is None else round(min(max(progress, 0.0), 1.0), 3)
    run.message = message
    run.counters = dict(counters)
    if new_errors:
        run.errors = [*run.errors, *new_errors][-MAX_ERRORS:]
    if state is not None:
        run.state = state
    run.heartbeat_at = func.now()
    db.flush()
    return run.cancel_requested


def finish(
    db: Session,
    run_id: int,
    *,
    status: RunStatus,
    message: str | None = None,
    error: str | None = None,
    result: dict[str, Any] | None = None,
) -> None:
    values: dict[str, Any] = {
        "status": status,
        "message": message,
        "error": error,
        "finished_at": func.now(),
        "heartbeat_at": func.now(),
    }
    if status is RunStatus.SUCCEEDED:
        values["progress"] = 1.0
    if result is not None:
        values["result"] = result
    db.execute(update(IngestionRun).where(IngestionRun.id == run_id).values(**values))


def requeue(db: Session, run_id: int, *, message: str) -> None:
    """Put an interrupted run back in the queue; it resumes from its saved state."""
    db.execute(
        update(IngestionRun)
        .where(IngestionRun.id == run_id, IngestionRun.status == RunStatus.RUNNING)
        .values(status=RunStatus.QUEUED, message=message)
    )


def recover_abandoned(db: Session, *, older_than: timedelta = ABANDONED_AFTER) -> int:
    """Running jobs whose worker died: requeue them, or fail them after MAX_ATTEMPTS."""
    stale = (
        IngestionRun.status == RunStatus.RUNNING,
        IngestionRun.heartbeat_at < func.now() - older_than,
    )
    failed = db.execute(
        update(IngestionRun)
        .where(*stale, IngestionRun.attempts >= MAX_ATTEMPTS)
        .values(
            status=RunStatus.FAILED,
            finished_at=func.now(),
            error="The job was interrupted too many times.",
        )
    )
    requeued = db.execute(
        update(IngestionRun)
        .where(*stale)
        .values(status=RunStatus.QUEUED, message="Interrupted; waiting to resume")
    )
    return int(failed.rowcount) + int(requeued.rowcount)  # type: ignore[attr-defined]


def schedule_daily_sync(db: Session, *, now: datetime | None = None) -> IngestionRun | None:
    """Queue a catalog sync unless one was created in the last 24 hours."""
    db.execute(select(func.pg_advisory_xact_lock(_DAILY_SYNC_LOCK)))
    since = (now - DAILY_SYNC_EVERY) if now is not None else func.now() - DAILY_SYNC_EVERY
    recent = db.scalar(
        select(
            exists().where(
                IngestionRun.kind == IngestionKind.SYNC_CATALOG,
                IngestionRun.created_at > since,
            )
        )
    )
    if recent:
        return None
    run, created = enqueue(db, IngestionKind.SYNC_CATALOG, {})
    return run if created else None


def recent_imports(db: Session, *, user_id: int, window: timedelta) -> list[datetime]:
    """When the user queued race imports within ``window``, oldest first."""
    return list(
        db.scalars(
            select(IngestionRun.created_at)
            .where(
                IngestionRun.created_by == user_id,
                IngestionRun.kind == IngestionKind.IMPORT_RACE,
                IngestionRun.created_at > func.now() - window,
            )
            .order_by(IngestionRun.created_at)
        )
    )
