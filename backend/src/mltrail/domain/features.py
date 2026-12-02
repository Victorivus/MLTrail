"""The model's feature schema and the one place feature rows are built.

Training rows (from a runner's passages), race prediction rows (from control points) and GPX
prediction rows (from an elevation profile) all come from here, so inference can never
drift from training (spec 03).

Column names, order and sign convention are those of the legacy ``features`` table (descent
is NEGATIVE: a race with 13812 m of descent has ``elevation_neg_total = -13812``). The legacy
models saw them in this order: training read ``SELECT * FROM features`` minus
``id, race_id, event_id, bib`` and the ``time`` target; race prediction selected the same
columns explicitly; GPX prediction used ``ai.gpx.FEATURE_COLUMNS``. All nine columns are model
inputs. Bump :data:`FEATURE_SCHEMA_VERSION` on any change so stale models are detected.
"""

from collections.abc import Sequence
from dataclasses import astuple, dataclass
from itertools import pairwise
from typing import NamedTuple

import pandas as pd

from mltrail.domain.gpx import Profile, normalize_cuts
from mltrail.domain.results import ControlPoint

FEATURE_SCHEMA_VERSION = 1

FEATURE_COLUMNS: tuple[str, ...] = (
    "dist_total",
    "elevation_pos_total",
    "elevation_neg_total",
    "dist_segment",
    "dist_cumul",
    "elevation_pos_segment",
    "elevation_pos_cumul",
    "elevation_neg_segment",
    "elevation_neg_cumul",
)
TARGET_COLUMN = "segment_seconds"

# Training uses legs only, not whole races, and only legs shorter than this: totals are the
# sum of legs, and short races look like legs anyway.
PARTIAL_MAX_KM = 30.0


@dataclass(frozen=True)
class SegmentFeatures:
    """One model input row; fields are in :data:`FEATURE_COLUMNS` order."""

    dist_total: float
    elevation_pos_total: int
    elevation_neg_total: int
    dist_segment: float
    dist_cumul: float
    elevation_pos_segment: int
    elevation_pos_cumul: int
    elevation_neg_segment: int
    elevation_neg_cumul: int

    def values(self) -> tuple[float, ...]:
        return astuple(self)


class TrainingRow(NamedTuple):
    # 0 is the whole race, 1..n the legs (``segment_features.seq``).
    seq: int
    features: SegmentFeatures
    segment_seconds: int


@dataclass(frozen=True)
class CourseSegment:
    from_km: float
    to_km: float
    features: SegmentFeatures


def feature_frame(rows: Sequence[SegmentFeatures]) -> pd.DataFrame:
    """Model input frame with exactly :data:`FEATURE_COLUMNS`, in order."""
    return pd.DataFrame([r.values() for r in rows], columns=list(FEATURE_COLUMNS))


def use_for_training(features: SegmentFeatures) -> bool:
    return features.dist_segment != features.dist_total and features.dist_segment < PARTIAL_MAX_KM


def _course_totals(points: Sequence[ControlPoint]) -> tuple[float, int, int]:
    return (
        max(p.distance_km for p in points),
        max(p.gain_m for p in points),
        min(p.loss_m for p in points),
    )


def _leg(totals: tuple[float, int, int], start: ControlPoint, end: ControlPoint) -> SegmentFeatures:
    dist_total, pos_total, neg_total = totals
    return SegmentFeatures(
        dist_total=dist_total,
        elevation_pos_total=pos_total,
        elevation_neg_total=neg_total,
        dist_segment=end.distance_km - start.distance_km,
        dist_cumul=end.distance_km,
        elevation_pos_segment=end.gain_m - start.gain_m,
        elevation_pos_cumul=end.gain_m,
        elevation_neg_segment=end.loss_m - start.loss_m,
        elevation_neg_cumul=end.loss_m,
    )


def whole_course(points: Sequence[ControlPoint]) -> SegmentFeatures:
    """The whole-race row: every segment and cumulative value equals the course total."""
    totals = _course_totals(points)
    end = ControlPoint(*totals)
    return _leg(totals, ControlPoint(0.0, 0, 0), end)


def _without_start(points: Sequence[ControlPoint]) -> list[ControlPoint]:
    # A start line at km 0 is not a leg (the legacy loader deleted those rows afterwards).
    return [p for i, p in enumerate(points) if i > 0 or p.distance_km > 0.0]


def course_segments(points: Sequence[ControlPoint]) -> list[SegmentFeatures]:
    """Prediction rows for a race: one per leg between consecutive control points.

    ``points`` are cumulative and in course order. The predicted finish is the sum of the
    legs, never a separate whole-race prediction.
    """
    totals = _course_totals(points)
    legs: list[SegmentFeatures] = []
    prev = ControlPoint(0.0, 0, 0)
    for point in _without_start(points):
        legs.append(_leg(totals, prev, point))
        prev = point
    return legs


def training_rows(
    points: Sequence[ControlPoint], elapsed_seconds: Sequence[int | None]
) -> list[TrainingRow]:
    """Training rows for one runner, from elapsed seconds at each control point.

    A missed passage (``None``) merges the legs around it, as the legacy loader's ``LAG`` over
    recorded passages did. The whole-race row (seq 0) only exists for finishers.
    """
    if len(points) != len(elapsed_seconds):
        raise ValueError("points and elapsed_seconds differ in length")
    totals = _course_totals(points)
    rows: list[TrainingRow] = []
    prev, prev_seconds = ControlPoint(0.0, 0, 0), 0
    for i, (point, seconds) in enumerate(zip(points, elapsed_seconds, strict=True)):
        if seconds is None:
            continue
        if i > 0 or point.distance_km > 0.0:
            rows.append(
                TrainingRow(len(rows) + 1, _leg(totals, prev, point), seconds - prev_seconds)
            )
        prev, prev_seconds = point, seconds
    finish = elapsed_seconds[-1] if points and points[-1].distance_km == totals[0] else None
    if finish is not None:
        recorded = [s for s in elapsed_seconds if s is not None]
        rows.insert(0, TrainingRow(0, whole_course(points), max(recorded)))
    return rows


def _interp(xs: Sequence[float], ys: Sequence[float], x: float) -> float:
    """Linear interpolation of ``ys`` at ``x`` over sorted ``xs``, clamped at the ends."""
    if not xs:
        return 0.0
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    lo, hi = 0, len(xs) - 1
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        if xs[mid] <= x:
            lo = mid
        else:
            hi = mid
    x0, x1 = xs[lo], xs[hi]
    if x1 == x0:
        return ys[lo]
    return ys[lo] + (x - x0) / (x1 - x0) * (ys[hi] - ys[lo])


def profile_segments(profile: Profile, boundaries: Sequence[float]) -> list[CourseSegment]:
    """Prediction rows for a GPX course split at ``boundaries`` (km).

    Start and finish are added; interior boundaries are cleaned with ``normalize_cuts`` and
    interpolated onto the profile. Distances are rounded to 10 m and elevations to metres.
    """
    total = profile.total_distance_km
    if total <= 0:
        return []
    edges = [0.0, *normalize_cuts(boundaries, total), total]
    pos_total = round(profile.total_gain_m)
    neg_total = round(profile.total_loss_m)

    segments: list[CourseSegment] = []
    for a, b in pairwise(edges):
        pos_a = _interp(profile.dist, profile.pos_cumul, a)
        pos_b = _interp(profile.dist, profile.pos_cumul, b)
        neg_a = _interp(profile.dist, profile.neg_cumul, a)
        neg_b = _interp(profile.dist, profile.neg_cumul, b)
        features = SegmentFeatures(
            dist_total=round(total, 2),
            elevation_pos_total=pos_total,
            elevation_neg_total=neg_total,
            dist_segment=round(b - a, 2),
            dist_cumul=round(b, 2),
            elevation_pos_segment=round(pos_b - pos_a),
            elevation_pos_cumul=round(pos_b),
            elevation_neg_segment=round(neg_b - neg_a),
            elevation_neg_cumul=round(neg_b),
        )
        segments.append(CourseSegment(round(a, 2), round(b, 2), features))
    return segments
