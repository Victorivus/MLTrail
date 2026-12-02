"""Uploaded GPX courses (docs/refactor/05-api.md, Courses).

A course stores its dense track once: points every 25 m with the GPX and the DEM elevation.
Profiles, D+/D- and prediction rows are derived from it on demand, for whichever elevation
source and smoothing the user picks.
"""

import gzip
import hashlib
import json
import math
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from pathlib import PurePath
from typing import Any, Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from mltrail.db.models import Course, DemStatus
from mltrail.domain.dem import (
    MIN_COVERAGE,
    RESAMPLE_STEP_KM,
    TileProvider,
    sample_elevations,
    tile_name,
)
from mltrail.domain.exceptions import NotFound, ValidationFailed
from mltrail.domain.features import CourseSegment, profile_segments
from mltrail.domain.gpx import GpxTrack, Profile, build_profile, parse_gpx, resample_track

MAX_PROFILE_POINTS = 2000
MAX_BOUNDARIES = 200
ELEVATION_SOURCES = ("dem", "gpx")


class TileIndex(TileProvider, Protocol):
    """A tile provider that can also say whether answering needs the network."""

    def is_cached(self, name: str) -> bool: ...


@dataclass(frozen=True)
class DenseTrack:
    lat: list[float]
    lon: list[float]
    dist: list[float]
    ele_gpx: list[float | None]
    ele_dem: list[float | None]

    def encode(self) -> bytes:
        payload = {
            "lat": [round(v, 6) for v in self.lat],
            "lon": [round(v, 6) for v in self.lon],
            "dist": self.dist,
            "ele_gpx": [None if v is None else round(v, 1) for v in self.ele_gpx],
            "ele_dem": [None if v is None else round(v, 1) for v in self.ele_dem],
        }
        return gzip.compress(json.dumps(payload, separators=(",", ":")).encode())

    @classmethod
    def decode(cls, blob: bytes) -> "DenseTrack":
        data = json.loads(gzip.decompress(blob))
        return cls(data["lat"], data["lon"], data["dist"], data["ele_gpx"], data["ele_dem"])

    def as_track(self, source: str) -> GpxTrack:
        eles = self.ele_dem if source == "dem" else self.ele_gpx
        return GpxTrack(lats=self.lat, lons=self.lon, eles=list(eles), dist_cumul=self.dist)


def _needs_network(lats: Sequence[float], lons: Sequence[float], tiles: TileIndex) -> bool:
    names = {tile_name(lat, lon) for lat, lon in zip(lats, lons, strict=True)}
    return not all(tiles.is_cached(name) for name in names)


def _with_dem(dense: DenseTrack, tiles: TileProvider) -> tuple[DenseTrack, float]:
    eles = sample_elevations(dense.lat, dense.lon, tiles)
    coverage = sum(e is not None for e in eles) / len(eles) if eles else 0.0
    return replace(dense, ele_dem=eles), coverage


def _apply_dem(course: Course, dense: DenseTrack, tiles: TileProvider) -> None:
    with_dem, coverage = _with_dem(dense, tiles)
    course.track = with_dem.encode()
    course.dem_coverage = round(coverage, 4)
    if coverage >= MIN_COVERAGE:
        course.dem_status = DemStatus.READY.value
    else:
        course.dem_status = DemStatus.UNAVAILABLE.value
        course.elevation_source = "gpx"


def upload(
    db: Session, *, user_id: int, filename: str, data: bytes, tiles: TileIndex
) -> tuple[Course, bool]:
    """Save a GPX as a course. Returns (course, created); a re-upload returns the original."""
    digest = hashlib.sha256(data).hexdigest()
    existing = db.scalar(
        select(Course).where(Course.user_id == user_id, Course.source_sha256 == digest)
    )
    if existing is not None:
        return existing, False
    track = parse_gpx(data)
    if track.n_points < 2 or track.total_distance_km <= 0:
        raise ValidationFailed("The GPX file has no track to follow.")
    dense_track = resample_track(track, RESAMPLE_STEP_KM)
    dense = DenseTrack(
        lat=dense_track.lats,
        lon=dense_track.lons,
        dist=dense_track.dist_cumul,
        ele_gpx=dense_track.eles,
        ele_dem=[None] * len(dense_track.lats),
    )
    name = PurePath(filename).stem.strip()[:100] or "Untitled course"
    course = Course(
        user_id=user_id,
        name=name,
        source_sha256=digest,
        track=dense.encode(),
        waypoints=[{"km": round(km, 3), "name": label} for km, label in track.control_points],
        elevation_source="dem",
        dem_status=DemStatus.PENDING.value,
    )
    if not _needs_network(dense.lat, dense.lon, tiles):
        _apply_dem(course, dense, tiles)
    if not track.has_elevation and course.dem_status == DemStatus.UNAVAILABLE.value:
        raise ValidationFailed("This GPX has no elevation and the terrain model doesn't cover it.")
    db.add(course)
    db.flush()
    return course, True


def get_course(db: Session, *, user_id: int, course_id: uuid.UUID) -> Course:
    course = db.scalar(select(Course).where(Course.id == course_id, Course.user_id == user_id))
    if course is None:
        raise NotFound("No such course.")
    return course


def list_courses(db: Session, *, user_id: int) -> Sequence[Course]:
    return db.scalars(
        select(Course)
        .where(Course.user_id == user_id)
        .options(undefer(Course.track))
        .order_by(Course.updated_at.desc())
    ).all()


def effective_source(course: Course, requested: str | None = None) -> str:
    """The elevation source to use: DEM only once it is ready and covers the course."""
    source = requested or course.elevation_source
    if source not in ELEVATION_SOURCES:
        raise ValidationFailed("elevation_source must be 'dem' or 'gpx'.")
    if source == "dem" and course.dem_status != DemStatus.READY.value:
        return "gpx"
    return source


def validate_boundaries(boundaries: Sequence[float], total_km: float) -> list[float]:
    if len(boundaries) > MAX_BOUNDARIES:
        raise ValidationFailed(f"At most {MAX_BOUNDARIES} splits.")
    if any(not math.isfinite(b) or b <= 0 or b >= total_km for b in boundaries):
        raise ValidationFailed(f"Splits must lie between 0 and {total_km:.2f} km.")
    return sorted(set(round(b, 3) for b in boundaries))


def update(
    course: Course,
    *,
    name: str | None,
    boundaries_km: Sequence[float] | None,
    elevation_source: str | None,
    smoothing_m: float | None,
) -> None:
    dense = DenseTrack.decode(course.track)
    if name is not None:
        course.name = name
    if boundaries_km is not None:
        course.boundaries_km = validate_boundaries(boundaries_km, dense.dist[-1])
    if elevation_source is not None:
        if elevation_source not in ELEVATION_SOURCES:
            raise ValidationFailed("elevation_source must be 'dem' or 'gpx'.")
        if elevation_source == "dem" and course.dem_status == DemStatus.UNAVAILABLE.value:
            raise ValidationFailed("The terrain model doesn't cover this course.")
        course.elevation_source = elevation_source
    if smoothing_m is not None:
        course.smoothing_m = smoothing_m
    course.updated_at = datetime.now(UTC)


@dataclass(frozen=True)
class CourseProfile:
    """A downsampled profile for display, plus totals for both elevation sources."""

    dist: list[float]
    lat: list[float]
    lon: list[float]
    ele_gpx: list[float | None]
    ele_dem: list[float | None]
    totals: dict[str, dict[str, float] | None]


def _stride(n: int, limit: int) -> list[int]:
    if n <= limit:
        return list(range(n))
    step = (n - 1) / (limit - 1)
    return sorted({round(k * step) for k in range(limit)})


def _totals(dense: DenseTrack, source: str, smoothing_m: float) -> dict[str, float] | None:
    eles = dense.ele_dem if source == "dem" else dense.ele_gpx
    if all(e is None for e in eles):
        return None
    profile = build_profile(dense.as_track(source), smoothing_m)
    return {"gain_m": round(profile.total_gain_m), "loss_m": round(-profile.total_loss_m)}


def profile(course: Course) -> CourseProfile:
    dense = DenseTrack.decode(course.track)
    keep = _stride(len(dense.dist), MAX_PROFILE_POINTS)
    return CourseProfile(
        dist=[dense.dist[i] for i in keep],
        lat=[dense.lat[i] for i in keep],
        lon=[dense.lon[i] for i in keep],
        ele_gpx=[dense.ele_gpx[i] for i in keep],
        ele_dem=[dense.ele_dem[i] for i in keep],
        totals={source: _totals(dense, source, course.smoothing_m) for source in ELEVATION_SOURCES},
    )


def total_distance_km(course: Course) -> float:
    return DenseTrack.decode(course.track).dist[-1]


def segments(
    course: Course,
    *,
    boundaries_km: Sequence[float] | None,
    elevation_source: str | None,
    smoothing_m: float | None,
) -> tuple[list[CourseSegment], Profile]:
    dense = DenseTrack.decode(course.track)
    source = effective_source(course, elevation_source)
    cuts = validate_boundaries(
        course.boundaries_km if boundaries_km is None else boundaries_km, dense.dist[-1]
    )
    course_profile = build_profile(
        dense.as_track(source), course.smoothing_m if smoothing_m is None else smoothing_m
    )
    return profile_segments(course_profile, cuts), course_profile


# --- Worker side ---------------------------------------------------------------------------


def claim_pending_dem(db: Session) -> Course | None:
    return db.scalar(
        select(Course)
        .where(Course.dem_status == DemStatus.PENDING.value)
        .order_by(Course.created_at)
        .with_for_update(skip_locked=True)
        .limit(1)
    )


def compute_dem(course: Course, tiles: TileProvider) -> None:
    """Fetch tiles as needed and store DEM elevations (worker only: may download)."""
    _apply_dem(course, DenseTrack.decode(course.track), tiles)


def summary(course: Course) -> dict[str, Any]:
    dense = DenseTrack.decode(course.track)
    source = effective_source(course)
    return {
        "distance_km": round(dense.dist[-1], 3),
        **(_totals(dense, source, course.smoothing_m) or {}),
    }
