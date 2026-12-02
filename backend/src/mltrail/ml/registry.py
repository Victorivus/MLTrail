"""Per-user models in the database (docs/refactor/03-models-and-ml.md).

The `models` table is also the training queue: a queued row is a job, claimed by the worker
with SELECT ... FOR UPDATE SKIP LOCKED. Its partial unique indexes enforce "one active model"
and "one training in flight" per user.
"""

import uuid
from collections import OrderedDict
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from mltrail.db.models import Model, ModelStatus, Result, SegmentFeature, Source, UserResult
from mltrail.domain.exceptions import Conflict, NotFound, ValidationFailed
from mltrail.domain.features import FEATURE_SCHEMA_VERSION, SegmentFeatures, use_for_training
from mltrail.ml import artifacts
from mltrail.ml.training import ALGORITHM, TrainedModel

MIN_TRAINING_RESULTS = 3
# Successful models kept per user besides the active one ("roll back").
KEEP_PER_USER = 5
IN_FLIGHT = (ModelStatus.QUEUED, ModelStatus.RUNNING)


class TrainingInFlight(Conflict):
    type = "training-in-flight"

    def __init__(self, model_id: uuid.UUID) -> None:
        super().__init__("A training is already queued or running.")
        self.model_id = model_id

    @property
    def extra(self) -> dict[str, object]:
        return {"model_id": str(self.model_id)}


class NoActiveModel(Conflict):
    type = "no-active-model"

    def __init__(self) -> None:
        super().__init__("You have no trained model yet. Train one from your results first.")


class StaleModel(Conflict):
    type = "stale-model"

    def __init__(self) -> None:
        super().__init__(
            "Your model was trained with an older version of the app. Please train it again."
        )


def get_model(db: Session, *, user_id: int, model_id: uuid.UUID) -> Model:
    """A model of this user. Someone else's id is 404, never 403, so ids can't be probed."""
    model = db.scalar(select(Model).where(Model.id == model_id, Model.user_id == user_id))
    if model is None:
        raise NotFound("No such model.")
    return model


def list_models(db: Session, *, user_id: int) -> Sequence[Model]:
    return db.scalars(
        select(Model).where(Model.user_id == user_id).order_by(Model.created_at.desc())
    ).all()


def training_selection(db: Session, *, user_id: int) -> list[int]:
    return list(
        db.scalars(
            select(UserResult.result_id)
            .join(Result, Result.id == UserResult.result_id)
            # Results added by hand have no splits to learn from.
            .where(
                UserResult.user_id == user_id,
                UserResult.include_in_training,
                Result.source == Source.LIVETRAIL,
            )
            .order_by(UserResult.result_id)
        )
    )


def enqueue_training(db: Session, *, user_id: int) -> Model:
    selection = training_selection(db, user_id=user_id)
    if len(selection) < MIN_TRAINING_RESULTS:
        raise ValidationFailed(
            f"Select at least {MIN_TRAINING_RESULTS} of your results for training"
            f" (you have {len(selection)})."
        )
    model = Model(
        user_id=user_id,
        status=ModelStatus.QUEUED,
        algorithm=ALGORITHM,
        feature_schema_version=FEATURE_SCHEMA_VERSION,
        training_set=selection,
        progress=0.0,
        progress_message="Waiting for the trainer",
    )
    try:
        with db.begin_nested():
            db.add(model)
            db.flush()
    except IntegrityError:
        existing = db.scalar(
            select(Model.id).where(Model.user_id == user_id, Model.status.in_(IN_FLIGHT))
        )
        raise TrainingInFlight(existing) from None  # type: ignore[arg-type]
    return model


def request_cancel(db: Session, model: Model) -> None:
    if model.status is ModelStatus.QUEUED:
        model.status = ModelStatus.CANCELLED
        model.finished_at = datetime.now(UTC)
        model.progress_message = "Cancelled"
    else:
        model.cancel_requested = True


def delete_model(db: Session, model: Model) -> None:
    if model.is_active:
        raise Conflict("This is your active model. Activate another one first.")
    if model.status in IN_FLIGHT:
        request_cancel(db, model)
        return
    db.delete(model)


def activate(db: Session, model: Model) -> None:
    if model.status is not ModelStatus.SUCCEEDED:
        raise Conflict("Only a successfully trained model can be used.")
    if not artifacts.is_compatible(model.library_versions):
        raise StaleModel
    db.execute(
        update(Model)
        .where(Model.user_id == model.user_id, Model.is_active, Model.id != model.id)
        .values(is_active=False)
    )
    db.flush()
    model.is_active = True


def active_model(db: Session, *, user_id: int) -> Model:
    model = db.scalar(select(Model).where(Model.user_id == user_id, Model.is_active))
    if model is None:
        raise NoActiveModel
    if model.status is ModelStatus.STALE or not artifacts.is_compatible(model.library_versions):
        if model.status is not ModelStatus.STALE:
            model.status = ModelStatus.STALE
        raise StaleModel
    return model


# Deserialized estimators by (model id, artifact sha256). An artifact never changes, so the
# cache can't serve one user's model under another's id. Per process; ~32 x a few MB.
_estimators: OrderedDict[tuple[uuid.UUID, str], Any] = OrderedDict()
CACHE_SIZE = 32


def load_estimator(db: Session, model: Model) -> Any:
    if model.artifact_sha256 is None:
        raise NoActiveModel
    key = (model.id, model.artifact_sha256)
    if key in _estimators:
        _estimators.move_to_end(key)
        return _estimators[key]
    blob = db.scalar(select(Model.artifact).where(Model.id == model.id))
    if blob is None:
        raise NoActiveModel
    estimator = artifacts.deserialize(blob, expected_sha256=model.artifact_sha256)
    _estimators[key] = estimator
    if len(_estimators) > CACHE_SIZE:
        _estimators.popitem(last=False)
    return estimator


# --- Worker side ---------------------------------------------------------------------------


def claim_next(db: Session) -> Model | None:
    """Mark the oldest queued model running and return it; None if the queue is empty."""
    model = db.scalar(
        select(Model)
        .where(Model.status == ModelStatus.QUEUED)
        .order_by(Model.created_at)
        .with_for_update(skip_locked=True)
        .limit(1)
    )
    if model is None:
        return None
    model.status = ModelStatus.RUNNING
    model.started_at = datetime.now(UTC)
    model.progress = 0.0
    model.progress_message = "Loading your race legs"
    return model


def fail_abandoned(db: Session, *, older_than: timedelta) -> int:
    """Runs a crashed worker left behind would otherwise block their user forever."""
    result = db.execute(
        update(Model)
        .where(
            Model.status == ModelStatus.RUNNING,
            Model.started_at < func.now() - older_than,
        )
        .values(
            status=ModelStatus.FAILED,
            finished_at=func.now(),
            error="Training was interrupted. Please try again.",
        )
    )
    return int(result.rowcount)  # type: ignore[attr-defined]


def training_data(
    db: Session, result_ids: Sequence[int]
) -> tuple[list[SegmentFeatures], list[int]]:
    """The legs of these results that the model trains on (legacy `only_partials`)."""
    rows = db.scalars(
        select(SegmentFeature)
        .join(Result, Result.id == SegmentFeature.result_id)
        .where(
            SegmentFeature.result_id.in_(list(result_ids)),
            SegmentFeature.seq > 0,
            Result.source == Source.LIVETRAIL,
        )
        .order_by(SegmentFeature.result_id, SegmentFeature.seq)
    ).all()
    features: list[SegmentFeatures] = []
    targets: list[int] = []
    for row in rows:
        f = SegmentFeatures(
            dist_total=row.dist_total,
            elevation_pos_total=row.elevation_pos_total,
            elevation_neg_total=row.elevation_neg_total,
            dist_segment=row.dist_segment,
            dist_cumul=row.dist_cumul,
            elevation_pos_segment=row.elevation_pos_segment,
            elevation_pos_cumul=row.elevation_pos_cumul,
            elevation_neg_segment=row.elevation_neg_segment,
            elevation_neg_cumul=row.elevation_neg_cumul,
        )
        if use_for_training(f) and row.segment_seconds > 0:
            features.append(f)
            targets.append(row.segment_seconds)
    return features, targets


def report_progress(db: Session, model_id: uuid.UUID, fraction: float, message: str) -> bool:
    """Write progress; return True if the user asked to cancel."""
    db.execute(
        update(Model)
        .where(Model.id == model_id)
        .values(progress=round(fraction, 3), progress_message=message)
    )
    return bool(db.scalar(select(Model.cancel_requested).where(Model.id == model_id)))


def finish(
    db: Session,
    model_id: uuid.UUID,
    *,
    status: ModelStatus,
    error: str | None = None,
    message: str | None = None,
) -> None:
    db.execute(
        update(Model)
        .where(Model.id == model_id)
        .values(status=status, error=error, progress_message=message, finished_at=func.now())
    )


def succeed(db: Session, model_id: uuid.UUID, trained: TrainedModel) -> None:
    """Store the artifact and make it the user's active model, in one transaction."""
    model = db.get(Model, model_id, with_for_update=True)
    if model is None:  # the user deleted their account meanwhile
        return
    blob = artifacts.serialize(trained.estimator)
    db.execute(
        update(Model).where(Model.user_id == model.user_id, Model.is_active).values(is_active=False)
    )
    db.flush()
    model.status = ModelStatus.SUCCEEDED
    model.is_active = True
    model.artifact = blob
    model.artifact_sha256 = artifacts.sha256(blob)
    model.artifact_format = artifacts.ARTIFACT_FORMAT
    model.hyperparams = trained.hyperparams
    model.metrics = trained.metrics
    model.library_versions = artifacts.library_versions()
    model.progress = 1.0
    model.progress_message = "Done"
    model.finished_at = datetime.now(UTC)
    db.flush()
    prune(db, user_id=model.user_id)  # type: ignore[arg-type]


def prune(db: Session, *, user_id: int) -> None:
    """Keep the active model and the KEEP_PER_USER most recent other successful ones."""
    keep = (
        select(Model.id)
        .where(Model.user_id == user_id, Model.status == ModelStatus.SUCCEEDED, ~Model.is_active)
        .order_by(Model.created_at.desc())
        .limit(KEEP_PER_USER)
    )
    db.execute(
        delete(Model).where(
            Model.user_id == user_id,
            Model.status == ModelStatus.SUCCEEDED,
            ~Model.is_active,
            Model.id.not_in(keep),
        )
    )
