import uuid
from typing import Annotated, Literal

from fastapi import APIRouter
from pydantic import Field, model_validator

from mltrail.api.deps import AuthDep, SessionDep
from mltrail.api.schemas import Schema
from mltrail.catalog import queries
from mltrail.courses import service
from mltrail.courses.service import MAX_BOUNDARIES
from mltrail.domain.exceptions import ValidationFailed
from mltrail.domain.features import PARTIAL_MAX_KM, SegmentFeatures, course_segments
from mltrail.domain.results import ControlPoint
from mltrail.ml import registry
from mltrail.ml.training import predict_seconds

router = APIRouter(tags=["predictions"])


class PredictionRequest(Schema):
    """Either a race, or a saved course with optional overrides of its saved settings."""

    race_id: Annotated[int, Field(gt=0)] | None = None
    course_id: uuid.UUID | None = None
    boundaries_km: Annotated[list[float], Field(max_length=MAX_BOUNDARIES)] | None = None
    elevation_source: Literal["dem", "gpx"] | None = None
    smoothing_m: Annotated[float, Field(ge=0, le=50)] | None = None

    @model_validator(mode="after")
    def one_target(self) -> "PredictionRequest":
        if (self.race_id is None) == (self.course_id is None):
            raise ValueError("Give exactly one of race_id and course_id.")
        return self


class PredictedSegment(Schema):
    from_km: float
    to_km: float
    dist_km: float
    gain_m: int
    loss_m: int
    seconds: int


class Prediction(Schema):
    model_id: uuid.UUID
    segments: list[PredictedSegment]
    # The sum of the segments, never a separate whole-race prediction.
    total_seconds: int
    warnings: list[str]


def _race_rows(db: SessionDep, race_id: int) -> list[SegmentFeatures]:
    _, _, points = queries.get_race(db, race_id)
    usable = [p for p in points if p.distance_km is not None and p.elevation_gain_m is not None]
    if len(usable) < 2:
        raise ValidationFailed("This race has no course profile to predict on.")
    # Domain control points carry descent as a negative number (the model's convention).
    return course_segments(
        [
            ControlPoint(
                float(p.distance_km or 0), p.elevation_gain_m or 0, -(p.elevation_loss_m or 0)
            )
            for p in usable
        ]
    )


def _course_rows(
    db: SessionDep, user_id: int, course_id: uuid.UUID, body: PredictionRequest
) -> list[SegmentFeatures]:
    course = service.get_course(db, user_id=user_id, course_id=course_id)
    segments, _ = service.segments(
        course,
        boundaries_km=body.boundaries_km,
        elevation_source=body.elevation_source,
        smoothing_m=body.smoothing_m,
    )
    return [s.features for s in segments]


@router.post("/predictions")
def predict(body: PredictionRequest, auth: AuthDep, db: SessionDep) -> Prediction:
    """Predict splits for a race or a saved course with the caller's active model."""
    if body.race_id is not None:
        rows = _race_rows(db, body.race_id)
    elif body.course_id is not None:
        rows = _course_rows(db, auth.user.id, body.course_id, body)
    else:  # excluded by the request validator
        raise ValidationFailed("Give exactly one of race_id and course_id.")
    model = registry.active_model(db, user_id=auth.user.id)
    estimator = registry.load_estimator(db, model)
    seconds = predict_seconds(estimator, rows)
    segments = [
        PredictedSegment(
            from_km=round(r.dist_cumul - r.dist_segment, 3),
            to_km=round(r.dist_cumul, 3),
            dist_km=round(r.dist_segment, 3),
            gain_m=r.elevation_pos_segment,
            loss_m=-r.elevation_neg_segment,
            seconds=s,
        )
        for r, s in zip(rows, seconds, strict=True)
    ]
    warnings = []
    if any(r.dist_segment >= PARTIAL_MAX_KM for r in rows):
        warnings.append(
            f"Some legs are longer than {PARTIAL_MAX_KM:g} km, beyond what the model was trained"
            " on; their times are less reliable."
        )
    return Prediction(
        model_id=model.id,
        segments=segments,
        total_seconds=sum(seconds),
        warnings=warnings,
    )
