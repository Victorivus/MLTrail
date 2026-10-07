"""The caller's own results and models (docs/refactor/05-api.md). Every query is scoped to the
session's user; another user's ids answer 404."""

import uuid
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Response
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from mltrail.api.catalog import EventOut
from mltrail.api.deps import AuthDep, SessionDep
from mltrail.api.schemas import Schema
from mltrail.db.models import Event, Model, ModelStatus, Race, Result, ResultStatus, UserResult
from mltrail.domain.exceptions import NotFound, ValidationFailed
from mltrail.ml import artifacts, registry

router = APIRouter(prefix="/me", tags=["me"])


class MyResult(Schema):
    result_id: int
    include_in_training: bool
    added_at: datetime
    surname: str | None
    name: str | None
    bib: str
    status: ResultStatus
    finish_seconds: int | None
    position: int | None
    event: EventOut
    race_id: int
    race_name: str
    distance_km: float | None
    elevation_gain_m: int | None


class MyResults(Schema):
    items: list[MyResult]
    min_training_results: int


def _my_results(db: SessionDep, user_id: int, result_id: int | None = None) -> list[MyResult]:
    statement = (
        select(UserResult, Result, Race, Event)
        .join(Result, Result.id == UserResult.result_id)
        .join(Race, Race.id == Result.race_id)
        .join(Event, Event.id == Race.event_id)
        .where(UserResult.user_id == user_id)
        .order_by(Race.start_at.desc().nulls_last(), Event.year.desc(), Result.id)
    )
    if result_id is not None:
        statement = statement.where(UserResult.result_id == result_id)
    return [
        MyResult(
            result_id=result.id,
            include_in_training=claim.include_in_training,
            added_at=claim.added_at,
            surname=result.surname,
            name=result.name,
            bib=result.bib,
            status=result.status,
            finish_seconds=result.finish_seconds,
            position=result.position,
            event=EventOut.model_validate(event),
            race_id=race.id,
            race_name=race.name,
            distance_km=float(race.distance_km) if race.distance_km is not None else None,
            elevation_gain_m=race.elevation_gain_m,
        )
        for claim, result, race, event in db.execute(statement)
    ]


@router.get("/results")
def list_my_results(auth: AuthDep, db: SessionDep) -> MyResults:
    return MyResults(
        items=_my_results(db, auth.user.id), min_training_results=registry.MIN_TRAINING_RESULTS
    )


class Claim(Schema):
    result_ids: Annotated[list[int], Field(min_length=1, max_length=200)]


@router.post("/results", status_code=204)
def claim_results(body: Claim, auth: AuthDep, db: SessionDep) -> None:
    """Mark results as mine. Idempotent; hidden or unknown results are refused."""
    ids = sorted(set(body.result_ids))
    found = set(db.scalars(select(Result.id).where(Result.id.in_(ids), ~Result.hidden)))
    if missing := [i for i in ids if i not in found]:
        raise ValidationFailed(f"Unknown results: {missing[:10]}")
    db.execute(
        insert(UserResult)
        .values([{"user_id": auth.user.id, "result_id": i} for i in ids])
        .on_conflict_do_nothing()
    )


class ClaimUpdate(Schema):
    include_in_training: bool


@router.patch("/results/{result_id}")
def update_claim(result_id: int, body: ClaimUpdate, auth: AuthDep, db: SessionDep) -> MyResult:
    claim = db.get(UserResult, (auth.user.id, result_id))
    if claim is None:
        raise NotFound("That result isn't one of yours.")
    claim.include_in_training = body.include_in_training
    db.flush()
    return _my_results(db, auth.user.id, result_id)[0]


@router.delete("/results/{result_id}", status_code=204)
def unclaim(result_id: int, auth: AuthDep, db: SessionDep) -> None:
    claim = db.get(UserResult, (auth.user.id, result_id))
    if claim is None:
        raise NotFound("That result isn't one of yours.")
    db.delete(claim)


class ModelOut(Schema):
    """A model version. The artifact itself is never returned."""

    id: uuid.UUID
    status: ModelStatus
    is_active: bool
    # False when the app's ML libraries changed since training: retrain to use it.
    is_usable: bool
    progress: float | None
    progress_message: str | None
    error: str | None
    algorithm: str
    hyperparams: dict[str, Any] | None
    metrics: dict[str, Any] | None
    training_result_count: int
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


def _model_out(model: Model) -> ModelOut:
    return ModelOut(
        id=model.id,
        status=model.status,
        is_active=model.is_active,
        is_usable=model.status is ModelStatus.SUCCEEDED
        and artifacts.is_compatible(model.library_versions),
        progress=model.progress,
        progress_message=model.progress_message,
        error=model.error,
        algorithm=model.algorithm,
        hyperparams=model.hyperparams,
        metrics=model.metrics,
        training_result_count=len(model.training_set),
        created_at=model.created_at,
        started_at=model.started_at,
        finished_at=model.finished_at,
    )


class ModelList(Schema):
    items: list[ModelOut]


@router.get("/models")
def list_models(auth: AuthDep, db: SessionDep) -> ModelList:
    return ModelList(items=[_model_out(m) for m in registry.list_models(db, user_id=auth.user.id)])


class Enqueued(Schema):
    model_id: uuid.UUID


@router.post("/models", status_code=202)
def train_model(auth: AuthDep, db: SessionDep) -> Enqueued:
    """Train on the current training selection. Poll GET /me/models/{id} for progress."""
    model = registry.enqueue_training(db, user_id=auth.user.id)
    return Enqueued(model_id=model.id)


@router.get("/models/{model_id}")
def get_model(model_id: uuid.UUID, auth: AuthDep, db: SessionDep) -> ModelOut:
    return _model_out(registry.get_model(db, user_id=auth.user.id, model_id=model_id))


@router.post("/models/{model_id}/activate")
def activate_model(model_id: uuid.UUID, auth: AuthDep, db: SessionDep) -> ModelOut:
    model = registry.get_model(db, user_id=auth.user.id, model_id=model_id)
    registry.activate(db, model)
    return _model_out(model)


@router.delete("/models/{model_id}", status_code=204)
def delete_model(model_id: uuid.UUID, auth: AuthDep, db: SessionDep) -> Response:
    """Cancel a queued or running training, or delete a kept version (not the active one)."""
    registry.delete_model(db, registry.get_model(db, user_id=auth.user.id, model_id=model_id))
    return Response(status_code=204)
