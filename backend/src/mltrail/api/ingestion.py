"""Admin view and control of LiveTrail ingestion runs (docs/refactor/05-api.md, Admin)."""

from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query, Request
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from mltrail.accounts import audit
from mltrail.api.deps import AdminDep, SessionDep, client_ip
from mltrail.api.pagination import Limit, decode_cursor, encode_cursor
from mltrail.api.schemas import Schema
from mltrail.db.models import IngestionKind, IngestionRun, Race, RunStatus, Source, User
from mltrail.domain.exceptions import NotFound
from mltrail.ingestion import runs
from mltrail.ingestion.params import BackfillParams, ImportRaceParams, SyncCatalogParams

router = APIRouter(prefix="/admin/ingestion-runs", tags=["admin"])


class IngestionRunOut(Schema):
    id: int
    kind: IngestionKind
    params: dict[str, Any]
    status: RunStatus
    # 0-1 while running; null when the job can't tell.
    progress: float | None
    message: str | None
    counters: dict[str, int]
    # Non-fatal problems, most recent last (at most 50).
    errors: list[str]
    # Why the run failed.
    error: str | None
    result: dict[str, Any] | None
    cancel_requested: bool
    attempts: int
    # Username of whoever queued it; null for the worker's daily sync.
    created_by: str | None
    created_at: datetime
    started_at: datetime | None
    heartbeat_at: datetime | None
    finished_at: datetime | None


def run_out(
    db: Session, run: IngestionRun, usernames: dict[int, str] | None = None
) -> IngestionRunOut:
    if usernames is None:
        usernames = _usernames(db, [run])
    return IngestionRunOut(
        id=run.id,
        kind=run.kind,
        params=run.params,
        status=run.status,
        progress=run.progress,
        message=run.message,
        counters=run.counters,
        errors=run.errors,
        error=run.error,
        result=run.result,
        cancel_requested=run.cancel_requested,
        attempts=run.attempts,
        created_by=usernames.get(run.created_by) if run.created_by is not None else None,
        created_at=run.created_at,
        started_at=run.started_at,
        heartbeat_at=run.heartbeat_at,
        finished_at=run.finished_at,
    )


def _usernames(db: Session, items: list[IngestionRun]) -> dict[int, str]:
    ids = {r.created_by for r in items if r.created_by is not None}
    if not ids:
        return {}
    rows = db.execute(select(User.id, User.username).where(User.id.in_(ids)))
    return {user_id: username for user_id, username in rows}


class IngestionRunList(Schema):
    items: list[IngestionRunOut]
    next_cursor: str | None
    # Whether any run is queued or running: the admin page polls while it is.
    active: bool


@router.get("", description="Newest first.")
def list_runs(
    _: AdminDep,
    db: SessionDep,
    limit: Limit = 50,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> IngestionRunList:
    after = decode_cursor(cursor, 1)
    before_id = int(after[0]) if after is not None and isinstance(after[0], int) else None
    items = list(runs.list_runs(db, limit=limit + 1, before_id=before_id))
    more = len(items) > limit
    items = items[:limit]
    usernames = _usernames(db, items)
    active = db.scalar(
        select(IngestionRun.id).where(IngestionRun.status.in_(runs.IN_FLIGHT)).limit(1)
    )
    return IngestionRunList(
        items=[run_out(db, r, usernames) for r in items],
        next_cursor=encode_cursor([items[-1].id]) if more and items else None,
        active=active is not None,
    )


@router.get("/{run_id}")
def get_run(run_id: int, _: AdminDep, db: SessionDep) -> IngestionRunOut:
    return run_out(db, runs.get(db, run_id))


class SyncCatalogRequest(Schema):
    kind: Literal["sync_catalog"]
    params: SyncCatalogParams = SyncCatalogParams()


class ImportRaceRequest(Schema):
    kind: Literal["import_race"]
    params: ImportRaceParams


class BackfillRequest(Schema):
    kind: Literal["backfill_categories"]
    params: BackfillParams


RunRequest = Annotated[
    SyncCatalogRequest | ImportRaceRequest | BackfillRequest, Field(discriminator="kind")
]


@router.post(
    "",
    status_code=202,
    description="Queue a job for the worker. If the same job is already queued or running,"
    " that run is returned instead.",
)
def create_run(
    body: RunRequest, auth: AdminDep, request: Request, db: SessionDep
) -> IngestionRunOut:
    if isinstance(body, BackfillRequest):
        # Only LiveTrail races can be backfilled: a user's own races are none of LiveTrail's.
        race = db.get(Race, body.params.race_id)
        if race is None or race.source is not Source.LIVETRAIL:
            raise NotFound("No such race.")
    params = body.params.model_dump()
    run, created = runs.enqueue(db, IngestionKind(body.kind), params, created_by=auth.user.id)
    audit.record(
        db,
        "admin.ingestion.enqueue",
        user_id=auth.user.id,
        ip=client_ip(request),
        kind=body.kind,
        params=params,
        run_id=run.id,
        created=created,
    )
    return run_out(db, run)


@router.delete(
    "/{run_id}",
    description="Cancel a run: a queued one at once, a running one at its next checkpoint.",
)
def cancel_run(run_id: int, auth: AdminDep, request: Request, db: SessionDep) -> IngestionRunOut:
    run = runs.get(db, run_id)
    runs.request_cancel(db, run)
    audit.record(
        db, "admin.ingestion.cancel", user_id=auth.user.id, ip=client_ip(request), run_id=run.id
    )
    return run_out(db, run)
