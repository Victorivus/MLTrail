"""The caller's own results and models (docs/refactor/05-api.md). Every query is scoped to the
session's user; another user's ids answer 404.

Results the user added by hand (source "manual") live in their own private race and event,
which only their owner ever sees (see models.Source).
"""

import uuid
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Response
from fastapi.exceptions import RequestValidationError
from pydantic import ConfigDict, Field, StringConstraints, ValidationError, model_validator
from sqlalchemy import exists, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import aliased

from mltrail.api.catalog import EventOut, SearchHit, SearchResults
from mltrail.api.deps import AuthDep, SessionDep
from mltrail.api.schemas import Schema
from mltrail.catalog import queries
from mltrail.db.models import (
    MANUAL_CODE_PREFIX,
    DismissedSuggestion,
    Event,
    Model,
    ModelStatus,
    Race,
    Result,
    ResultStatus,
    Source,
    UserResult,
)
from mltrail.domain.exceptions import Conflict, NotFound, ValidationFailed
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
    race_start_at: datetime | None
    distance_km: float | None
    elevation_gain_m: int | None
    # Everyone who finished the race, for "203 / 970" and the share of the field behind.
    # For a result added by hand, the field size the user reported (0 when they didn't).
    finishers: int
    # Places in the runner's sex and category. Their field sizes are only known for a result
    # added by hand (as reported); None otherwise.
    sex_position: int | None
    category_position: int | None
    sex_finishers: int | None
    category_finishers: int | None
    # "manual": added by hand. Private, no race page, no splits (so never used for training).
    source: Source


class MyResults(Schema):
    items: list[MyResult]
    min_training_results: int


def _my_results(db: SessionDep, user_id: int, result_id: int | None = None) -> list[MyResult]:
    other = aliased(Result)
    finishers = (
        select(func.count())
        .where(other.race_id == Race.id, other.status == ResultStatus.FINISHED)
        .correlate(Race)
        .scalar_subquery()
    )
    statement = (
        select(UserResult, Result, Race, Event, finishers)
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
            race_start_at=race.start_at,
            distance_km=float(race.distance_km) if race.distance_km is not None else None,
            elevation_gain_m=race.elevation_gain_m,
            finishers=finished
            if race.source is Source.LIVETRAIL
            else (race.reported_finishers or 0),
            sex_position=result.sex_position,
            category_position=result.category_position,
            sex_finishers=result.reported_sex_finishers,
            category_finishers=result.reported_category_finishers,
            source=result.source,
        )
        for claim, result, race, event, finished in db.execute(statement)
    ]


@router.get("/results")
def list_my_results(auth: AuthDep, db: SessionDep) -> MyResults:
    return MyResults(
        items=_my_results(db, auth.user.id), min_training_results=registry.MIN_TRAINING_RESULTS
    )


SUGGESTION_LIMIT = 20


@router.get("/results/suggestions")
def suggest_results(auth: AuthDep, db: SessionDep) -> SearchResults:
    """Unclaimed results under the same name as the caller's claims (accents and case aside)."""
    rows = queries.suggest_results(db, user_id=auth.user.id, limit=SUGGESTION_LIMIT)
    return SearchResults(
        items=[
            SearchHit(
                result_id=result.id,
                surname=result.surname,
                name=result.name,
                bib=result.bib,
                status=result.status,
                finish_seconds=result.finish_seconds,
                position=result.position,
                event=EventOut.model_validate(event),
                race_id=race.id,
                race_name=race.name,
                race_start_at=race.start_at,
                distance_km=float(race.distance_km) if race.distance_km is not None else None,
                elevation_gain_m=race.elevation_gain_m,
            )
            for result, race, event in rows
        ]
    )


@router.post("/results/suggestions/{result_id}/dismiss", status_code=204)
def dismiss_suggestion(result_id: int, auth: AuthDep, db: SessionDep) -> None:
    """ "Not me": stop suggesting this result. Idempotent; search can still find and claim it."""
    if db.scalar(select(Result.id).where(Result.id == result_id, ~Result.hidden)) is None:
        raise NotFound("No such result.")
    db.execute(
        insert(DismissedSuggestion)
        .values(user_id=auth.user.id, result_id=result_id)
        .on_conflict_do_nothing()
    )


class Claim(Schema):
    result_ids: Annotated[list[int], Field(min_length=1, max_length=200)]


@router.post("/results", status_code=204)
def claim_results(body: Claim, auth: AuthDep, db: SessionDep) -> None:
    """Mark results as mine. Idempotent; hidden or unknown results are refused."""
    ids = sorted(set(body.result_ids))
    # The public catalog only: a manual result is claimed by its owner when it's made.
    found = set(
        db.scalars(
            select(Result.id).where(Result.id.in_(ids), ~Result.hidden, queries.public(Result))
        )
    )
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
    if body.include_in_training:
        source = db.scalar(select(Result.source).where(Result.id == result_id))
        if source is not Source.LIVETRAIL:
            raise ValidationFailed(NO_TRAINING_WITHOUT_SPLITS)
    claim.include_in_training = body.include_in_training
    db.flush()
    return _my_results(db, auth.user.id, result_id)[0]


@router.delete(
    "/results/{result_id}",
    status_code=204,
    description="Unclaim a result. One added by hand is deleted, with its race and event.",
)
def unclaim(result_id: int, auth: AuthDep, db: SessionDep) -> None:
    claim = db.get(UserResult, (auth.user.id, result_id))
    if claim is None:
        raise NotFound("That result isn't one of yours.")
    owned = _owned_manual(db, auth.user.id, result_id)
    if owned is None:
        db.delete(claim)
        return
    result, race, event = owned
    # The claim goes with the result (ON DELETE CASCADE), then whatever that leaves empty.
    db.delete(result)
    db.flush()
    if not db.scalar(select(exists().where(Result.race_id == race.id))):
        db.delete(race)
        db.flush()
    if not db.scalar(select(exists().where(Race.event_id == event.id))):
        db.delete(event)


# --- Results added by hand ----------------------------------------------------------------

NO_TRAINING_WITHOUT_SPLITS = (
    "A result added by hand has no split times, so it can't be used for training."
)
# Plenty for a lifetime of racing; bounds what one account can write.
MAX_MANUAL_RESULTS = 1000
MAX_FINISH_SECONDS = 14 * 24 * 3600
EARLIEST_RACE_DATE = date(1970, 1, 1)
# A result needs a bib; this one is never shown.
MANUAL_BIB = "manual"
# One line of printable text: no control characters (Postgres refuses NUL bytes anyway), and
# no bidirectional overrides, which could make a name display as something else.
PRINTABLE = r"^[^\x00-\x1f\x7f-\x9f‪-‮⁦-⁩]+$"

Label = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120, pattern=PRINTABLE)
]
Country = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60, pattern=PRINTABLE)
]
DistanceKm = Annotated[float, Field(ge=0.1, le=1000)]
GainM = Annotated[int, Field(ge=0, le=50_000)]
FinishSeconds = Annotated[int, Field(gt=0, le=MAX_FINISH_SECONDS)]
Place = Annotated[int, Field(ge=1, le=100_000)]
ManualStatus = Literal["finished", "dnf"]


class ManualResultIn(Schema):
    """A result for a race MLTrail doesn't import. Only its owner can ever see it."""

    event_name: Label
    race_name: Label
    race_date: date
    distance_km: DistanceKm
    elevation_gain_m: GainM
    status: ManualStatus
    # Required when finished; must be empty for a DNF.
    finish_seconds: FinishSeconds | None = None
    # Overall position (finishers only), and how many finished, for the top-% rank.
    position: Place | None = None
    finishers: Place | None = None
    # The same in the runner's sex and in their category, each optional.
    sex_position: Place | None = None
    sex_finishers: Place | None = None
    category_position: Place | None = None
    category_finishers: Place | None = None
    country: Country | None = None

    @model_validator(mode="after")
    def consistent(self) -> "ManualResultIn":
        # A day of slack: it's already tomorrow somewhere.
        latest = datetime.now(UTC).date() + timedelta(days=1)
        if not EARLIEST_RACE_DATE <= self.race_date <= latest:
            raise ValueError(
                f"The race date must be between {EARLIEST_RACE_DATE.isoformat()} and today."
            )
        if self.status == "finished" and self.finish_seconds is None:
            raise ValueError("Give your finish time.")
        places = (self.position, self.sex_position, self.category_position)
        sizes = (self.finishers, self.sex_finishers, self.category_finishers)
        if self.status == "dnf" and (
            self.finish_seconds is not None or any(p is not None for p in places)
        ):
            raise ValueError("A DNF has no finish time or position.")
        for place, size in zip(places, sizes, strict=True):
            if place is not None and size is not None and place > size:
                raise ValueError("Your position can't be past the number of finishers.")
        # Your sex and your category are part of the whole field.
        for place in (self.sex_position, self.category_position):
            if place is not None and self.position is not None and place > self.position:
                raise ValueError("A sex or category position can't be past your overall one.")
        for size in (self.sex_finishers, self.category_finishers):
            if size is not None and self.finishers is not None and size > self.finishers:
                raise ValueError("A sex or category can't have more finishers than the race.")
        return self


class ManualResultPatch(Schema):
    """The fields to change; the result they make is checked like a new one."""

    event_name: Label | None = None
    race_name: Label | None = None
    race_date: date | None = None
    distance_km: DistanceKm | None = None
    elevation_gain_m: GainM | None = None
    status: ManualStatus | None = None
    finish_seconds: FinishSeconds | None = None
    position: Place | None = None
    finishers: Place | None = None
    sex_position: Place | None = None
    sex_finishers: Place | None = None
    category_position: Place | None = None
    category_finishers: Place | None = None
    country: Country | None = None


def _owned_manual(
    db: SessionDep, user_id: int, result_id: int
) -> tuple[Result, Race, Event] | None:
    """The caller's own manual result with its race and event; None for anything else."""
    row = db.execute(
        select(Result, Race, Event)
        .join(Race, Race.id == Result.race_id)
        .join(Event, Event.id == Race.event_id)
        .where(
            Result.id == result_id,
            Result.source == Source.MANUAL,
            Result.owner_user_id == user_id,
            Race.owner_user_id == user_id,
            Event.owner_user_id == user_id,
        )
    ).one_or_none()
    if row is None:
        return None
    result, race, event = row
    return result, race, event


def _apply(body: ManualResultIn, result: Result, race: Race, event: Event) -> None:
    event.name = body.event_name
    event.year = body.race_date.year
    event.country = body.country
    race.name = body.race_name
    # Midnight of the race day as wall-clock time (time_zone NULL), like LiveTrail's starts.
    race.start_at = datetime.combine(body.race_date, time(), tzinfo=UTC)
    race.time_zone = None
    race.distance_km = Decimal(str(round(body.distance_km, 3)))
    race.elevation_gain_m = body.elevation_gain_m
    race.reported_finishers = body.finishers
    result.status = ResultStatus(body.status)
    result.finish_seconds = body.finish_seconds
    result.position = body.position
    result.sex_position = body.sex_position
    result.reported_sex_finishers = body.sex_finishers
    result.category_position = body.category_position
    result.reported_category_finishers = body.category_finishers


def _manual_code() -> str:
    return f"{MANUAL_CODE_PREFIX}{uuid.uuid4().hex}"


@router.post("/results/manual", status_code=201)
def add_manual_result(body: ManualResultIn, auth: AuthDep, db: SessionDep) -> MyResult:
    """Add a result by hand, for a race MLTrail doesn't import. It's private to you, and
    counts in your profile but not in training (it has no split times)."""
    user_id = auth.user.id
    count = db.scalar(
        select(func.count()).where(Result.owner_user_id == user_id, Result.source == Source.MANUAL)
    )
    if (count or 0) >= MAX_MANUAL_RESULTS:
        raise Conflict(f"You can add up to {MAX_MANUAL_RESULTS} results by hand.")
    event = Event(
        code=_manual_code(),
        year=body.race_date.year,
        name=body.event_name,
        source=Source.MANUAL,
        owner_user_id=user_id,
    )
    db.add(event)
    db.flush()
    race = Race(
        event_id=event.id,
        code=_manual_code(),
        name=body.race_name,
        source=Source.MANUAL,
        owner_user_id=user_id,
    )
    db.add(race)
    db.flush()
    result = Result(race_id=race.id, bib=MANUAL_BIB, source=Source.MANUAL, owner_user_id=user_id)
    _apply(body, result, race, event)
    db.add(result)
    db.flush()
    db.add(UserResult(user_id=user_id, result_id=result.id, include_in_training=False))
    db.flush()
    return _my_results(db, user_id, result.id)[0]


def _current(result: Result, race: Race, event: Event) -> dict[str, Any]:
    return {
        "event_name": event.name,
        "race_name": race.name,
        "race_date": race.start_at.date() if race.start_at else date(event.year, 1, 1),
        "distance_km": float(race.distance_km) if race.distance_km is not None else None,
        "elevation_gain_m": race.elevation_gain_m,
        "status": result.status.value,
        "finish_seconds": result.finish_seconds,
        "position": result.position,
        "finishers": race.reported_finishers,
        "sex_position": result.sex_position,
        "sex_finishers": result.reported_sex_finishers,
        "category_position": result.category_position,
        "category_finishers": result.reported_category_finishers,
        "country": event.country,
    }


@router.patch("/results/manual/{result_id}")
def edit_manual_result(
    result_id: int, body: ManualResultPatch, auth: AuthDep, db: SessionDep
) -> MyResult:
    """Change a result you added by hand. Only the fields sent change."""
    owned = _owned_manual(db, auth.user.id, result_id)
    if owned is None:
        raise NotFound("That result isn't one of yours.")
    result, race, event = owned
    merged = _current(result, race, event) | body.model_dump(exclude_unset=True)
    try:
        checked = ManualResultIn.model_validate(merged)
    except ValidationError as exc:
        raise RequestValidationError(
            [{"loc": ["body", *e["loc"]], "msg": e["msg"]} for e in exc.errors()]
        ) from None
    _apply(checked, result, race, event)
    db.flush()
    return _my_results(db, auth.user.id, result_id)[0]


class ModelMetrics(Schema):
    """Hold-out quality of a trained model. Errors are per leg (segment), in seconds."""

    model_config = ConfigDict(extra="allow")

    holdout_mae_seconds: float | None = None
    holdout_r2: float | None = None
    n_train: int | None = None
    n_test: int | None = None
    cv_explained_variance: float | None = None
    duration_seconds: float | None = None


class ModelOut(Schema):
    """A model version. The artifact itself is never returned."""

    id: uuid.UUID
    # "stale" whenever a succeeded model can't be used with this version of the app.
    status: ModelStatus
    is_active: bool
    is_usable: bool
    # The user asked to stop a running training; it stops at the next checkpoint.
    cancel_requested: bool
    progress: float | None
    progress_message: str | None
    error: str | None
    algorithm: str
    hyperparams: dict[str, Any] | None
    metrics: ModelMetrics | None
    training_result_count: int
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


def _model_out(model: Model) -> ModelOut:
    usable = model.status is ModelStatus.SUCCEEDED and artifacts.is_compatible(
        model.library_versions
    )
    status = (
        ModelStatus.STALE if model.status is ModelStatus.SUCCEEDED and not usable else model.status
    )
    return ModelOut(
        id=model.id,
        status=status,
        is_active=model.is_active,
        is_usable=usable,
        cancel_requested=model.cancel_requested,
        progress=model.progress,
        progress_message=model.progress_message,
        error=model.error,
        algorithm=model.algorithm,
        hyperparams=model.hyperparams,
        metrics=ModelMetrics.model_validate(model.metrics) if model.metrics else None,
        training_result_count=len(model.training_set),
        created_at=model.created_at,
        started_at=model.started_at,
        finished_at=model.finished_at,
    )


class ModelList(Schema):
    items: list[ModelOut]


@router.get("/models", description="Newest first.")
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
