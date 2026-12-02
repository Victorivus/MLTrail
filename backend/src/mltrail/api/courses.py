"""GPX courses (docs/refactor/05-api.md). Scoped to the caller; other users' ids are 404."""

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response, UploadFile
from pydantic import Field

from mltrail.api.deps import AuthDep, SessionDep
from mltrail.api.schemas import Schema
from mltrail.courses import service
from mltrail.courses.service import TileIndex
from mltrail.db.models import DemStatus
from mltrail.domain.gpx import MAX_GPX_BYTES

router = APIRouter(prefix="/courses", tags=["courses"])


def get_tiles(request: Request) -> TileIndex:
    tiles: TileIndex = request.app.state.tiles
    return tiles


TilesDep = Annotated[TileIndex, Depends(get_tiles)]


class Waypoint(Schema):
    km: float
    name: str


ElevationSource = Literal["dem", "gpx"]


class CourseSummary(Schema):
    id: uuid.UUID
    name: str
    distance_km: float
    gain_m: float | None
    loss_m: float | None
    dem_status: DemStatus
    created_at: datetime
    updated_at: datetime


class ElevationTotals(Schema):
    gain_m: float
    loss_m: float


class ProfileOut(Schema):
    """Downsampled to at most 2,000 points; index i of every list is the same point."""

    dist_km: list[float]
    lat: list[float]
    lon: list[float]
    ele_gpx: list[float | None]
    ele_dem: list[float | None]
    totals: dict[str, ElevationTotals | None]


class CourseDetail(CourseSummary):
    waypoints: list[Waypoint]
    boundaries_km: list[float]
    # The source used now: "gpx" while DEM elevations are pending or unavailable.
    elevation_source: ElevationSource
    # The user's saved choice, applied once DEM elevations are ready.
    saved_elevation_source: ElevationSource
    smoothing_m: float
    dem_coverage: float | None
    profile: ProfileOut


def _summary(course: Any) -> CourseSummary:
    totals = service.summary(course)
    return CourseSummary(
        id=course.id,
        name=course.name,
        distance_km=totals["distance_km"],
        gain_m=totals.get("gain_m"),
        loss_m=totals.get("loss_m"),
        dem_status=DemStatus(course.dem_status),
        created_at=course.created_at,
        updated_at=course.updated_at,
    )


def _detail(course: Any) -> CourseDetail:
    p = service.profile(course)
    return CourseDetail(
        **_summary(course).model_dump(),
        waypoints=[Waypoint(**w) for w in course.waypoints],
        boundaries_km=list(course.boundaries_km),
        elevation_source=service.effective_source(course),
        saved_elevation_source=course.elevation_source,
        smoothing_m=course.smoothing_m,
        dem_coverage=course.dem_coverage,
        profile=ProfileOut(
            dist_km=p.dist,
            lat=p.lat,
            lon=p.lon,
            ele_gpx=p.ele_gpx,
            ele_dem=p.ele_dem,
            totals={k: ElevationTotals(**v) if v else None for k, v in p.totals.items()},
        ),
    )


class CourseList(Schema):
    items: list[CourseSummary]


@router.get("")
def list_courses(auth: AuthDep, db: SessionDep) -> CourseList:
    return CourseList(items=[_summary(c) for c in service.list_courses(db, user_id=auth.user.id)])


@router.post(
    "",
    status_code=201,
    responses={200: {"model": CourseDetail, "description": "This file was already uploaded"}},
)
async def upload_course(
    file: UploadFile,
    response: Response,
    auth: AuthDep,
    db: SessionDep,
    tiles: TilesDep,
) -> CourseDetail:
    """Upload a .gpx (at most 10 MB). DEM elevations are added at once when the terrain tiles
    are cached; otherwise `dem_status` is "pending" until the worker has fetched them."""
    if not (file.filename or "").lower().endswith(".gpx"):
        raise HTTPException(415, "Upload a .gpx file.")
    data = await file.read(MAX_GPX_BYTES + 1)
    if len(data) > MAX_GPX_BYTES:
        raise HTTPException(413, "GPX files are limited to 10 MB.")
    course, created = service.upload(
        db, user_id=auth.user.id, filename=file.filename or "", data=data, tiles=tiles
    )
    if not created:
        response.status_code = 200
    return _detail(course)


@router.get("/{course_id}")
def get_course(course_id: uuid.UUID, auth: AuthDep, db: SessionDep) -> CourseDetail:
    return _detail(service.get_course(db, user_id=auth.user.id, course_id=course_id))


class CourseUpdate(Schema):
    name: Annotated[str, Field(min_length=1, max_length=100)] | None = None
    boundaries_km: Annotated[list[float], Field(max_length=service.MAX_BOUNDARIES)] | None = None
    elevation_source: ElevationSource | None = None
    smoothing_m: Annotated[float, Field(ge=0, le=50)] | None = None


@router.patch("/{course_id}")
def update_course(
    course_id: uuid.UUID, body: CourseUpdate, auth: AuthDep, db: SessionDep
) -> CourseDetail:
    course = service.get_course(db, user_id=auth.user.id, course_id=course_id)
    service.update(
        course,
        name=body.name,
        boundaries_km=body.boundaries_km,
        elevation_source=body.elevation_source,
        smoothing_m=body.smoothing_m,
    )
    db.flush()
    return _detail(course)


@router.delete("/{course_id}", status_code=204)
def delete_course(course_id: uuid.UUID, auth: AuthDep, db: SessionDep) -> Response:
    db.delete(service.get_course(db, user_id=auth.user.id, course_id=course_id))
    return Response(status_code=204)
