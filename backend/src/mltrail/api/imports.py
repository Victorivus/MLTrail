"""Users asking for a LiveTrail race that isn't in MLTrail yet (docs/refactor/05-api.md).

The request only queues an import; the worker fetches the race (never in a web request).
Users may queue a few imports a day, for races not yet in the database; admins anything.
"""

import math
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import select

from mltrail.accounts import audit
from mltrail.api.deps import AuthDep, SessionDep, client_ip
from mltrail.api.schemas import Schema
from mltrail.db.models import (
    Event,
    IngestionKind,
    IngestionRun,
    Race,
    RunStatus,
    Source,
    UserRole,
)
from mltrail.domain.exceptions import Conflict, NotFound
from mltrail.ingestion import runs
from mltrail.ingestion.params import EventCode, RaceCode, Year

router = APIRouter(prefix="/imports", tags=["imports"])

IMPORTS_PER_DAY = 10
WINDOW = timedelta(days=1)


class ImportRequest(Schema):
    event_code: EventCode
    year: Year
    race_code: RaceCode


class ImportQueued(Schema):
    run_id: int


class RaceAlreadyImported(Conflict):
    type = "race-exists"

    def __init__(self, race_id: int) -> None:
        super().__init__("This race is already in MLTrail.")
        self.race_id = race_id

    @property
    def extra(self) -> dict[str, object]:
        return {"race_id": self.race_id}


class ImportInFlight(Conflict):
    type = "import-in-flight"

    def __init__(self) -> None:
        super().__init__("This race is already being imported. Check back in a few minutes.")


@router.post(
    "",
    status_code=202,
    description=f"Queue the import of a LiveTrail race. Users: {IMPORTS_PER_DAY} a day, only"
    " for races not yet in MLTrail. Poll GET /imports/{run_id} for the outcome.",
)
def request_import(
    body: ImportRequest, auth: AuthDep, request: Request, db: SessionDep
) -> ImportQueued:
    is_admin = auth.user.role is UserRole.ADMIN
    if not is_admin:
        existing = db.scalar(
            select(Race.id)
            .join(Event, Event.id == Race.event_id)
            .where(
                Event.code == body.event_code,
                Event.year == body.year,
                Race.code == body.race_code,
                Race.source == Source.LIVETRAIL,
            )
        )
        if existing is not None:
            raise RaceAlreadyImported(existing)
        recent = runs.recent_imports(db, user_id=auth.user.id, window=WINDOW)
        if len(recent) >= IMPORTS_PER_DAY:
            frees_at = recent[-IMPORTS_PER_DAY] + WINDOW
            wait = max(1, math.ceil((frees_at - datetime.now(UTC)).total_seconds()))
            raise HTTPException(
                429,
                f"You can import {IMPORTS_PER_DAY} races a day. Try again later.",
                headers={"Retry-After": str(wait)},
            )
    run, created = runs.enqueue(
        db, IngestionKind.IMPORT_RACE, body.model_dump(), created_by=auth.user.id
    )
    if not created and not is_admin and run.created_by != auth.user.id:
        # Someone else's run: its id isn't the caller's to follow.
        raise ImportInFlight
    if created:
        audit.record(
            db,
            "import.request",
            user_id=auth.user.id,
            ip=client_ip(request),
            run_id=run.id,
            **body.model_dump(),
        )
    return ImportQueued(run_id=run.id)


class ImportOut(Schema):
    id: int
    event_code: str
    year: int
    race_code: str
    status: RunStatus
    progress: float | None
    message: str | None
    # Why it failed, if it did.
    error: str | None
    # The imported race, once the run has succeeded.
    race_id: int | None
    created_at: datetime
    finished_at: datetime | None


@router.get("/{run_id}", description="An import the caller queued (admins: any import run).")
def get_import(run_id: int, auth: AuthDep, db: SessionDep) -> ImportOut:
    run = db.get(IngestionRun, run_id)
    mine = run is not None and (auth.user.role is UserRole.ADMIN or run.created_by == auth.user.id)
    if run is None or not mine or run.kind is not IngestionKind.IMPORT_RACE:
        raise NotFound("No such import.")
    race_id = (run.result or {}).get("race_id")
    return ImportOut(
        id=run.id,
        event_code=str(run.params.get("event_code", "")),
        year=int(run.params.get("year", 0)),
        race_code=str(run.params.get("race_code", "")),
        status=run.status,
        progress=run.progress,
        message=run.message,
        error=run.error,
        race_id=race_id if isinstance(race_id, int) else None,
        created_at=run.created_at,
        finished_at=run.finished_at,
    )
