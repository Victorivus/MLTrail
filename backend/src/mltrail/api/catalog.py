"""Events, races and results (docs/refactor/05-api.md, Catalog). Any logged-in user."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import Field

from mltrail.api.deps import SessionDep, get_auth
from mltrail.api.pagination import Limit, decode_cursor, encode_cursor
from mltrail.api.schemas import Schema
from mltrail.catalog import queries
from mltrail.db.models import Event, Race, ResultStatus
from mltrail.domain.splits import leg_stats

router = APIRouter(tags=["catalog"], dependencies=[Depends(get_auth)])


class EventOut(Schema):
    id: int
    code: str
    year: int
    name: str
    country: str | None


class YearCount(Schema):
    year: int
    events: int


class YearList(Schema):
    items: list[YearCount]


@router.get("/events/years", description="Years that have events, newest first.")
def event_years(db: SessionDep) -> YearList:
    return YearList(items=[YearCount(year=y, events=n) for y, n in queries.event_years(db)])


class PickerRace(Schema):
    id: int
    name: str
    distance_km: float | None
    elevation_gain_m: int | None
    # Control points with a distance and D+. Under 2, the race has no course to predict on.
    control_points: int


class PickerEvent(Schema):
    code: str
    # The latest edition that has races: its name, year and races.
    name: str
    year: int
    races: list[PickerRace]
    # Every year of the event that has races, newest first, to pick another edition.
    years: list[int]


class PickerEventList(Schema):
    items: list[PickerEvent]


@router.get(
    "/events/latest",
    description="One entry per event code (not per year): the latest edition that has races, "
    "with those races and their usable control point counts. Sorted by name.",
)
def latest_events(db: SessionDep) -> PickerEventList:
    # One row per event code (~360 in production, ~80 KB of JSON): small enough to send whole,
    # so the picker can search it locally without a request per keystroke.
    return PickerEventList(
        items=[_picker_event(*edition) for edition in queries.latest_editions(db)]
    )


@router.get("/events/edition", description="One edition of an event, as the picker shows it.")
def picker_edition(
    code: Annotated[str, Query(min_length=1, max_length=100)],
    year: Annotated[int, Query(ge=1900, le=2100)],
    db: SessionDep,
) -> PickerEvent:
    return _picker_event(*queries.picker_edition(db, code=code, year=year))


def _picker_event(event: Event, races: list[tuple[Race, int]], years: list[int]) -> PickerEvent:
    return PickerEvent(
        code=event.code,
        name=event.name,
        year=event.year,
        races=[
            PickerRace(
                id=race.id,
                name=race.name,
                distance_km=_km(race.distance_km),
                elevation_gain_m=race.elevation_gain_m,
                control_points=count,
            )
            for race, count in races
        ],
        years=years,
    )


class EventSummary(EventOut):
    race_count: int


class EventPage(Schema):
    items: list[EventSummary]
    next_cursor: str | None


@router.get("/events")
def list_events(
    db: SessionDep,
    q: Annotated[str | None, Query(min_length=2, max_length=100)] = None,
    year: Annotated[int | None, Query(ge=1990, le=2100)] = None,
    limit: Limit = 50,
    cursor: str | None = None,
) -> EventPage:
    rows, next_key = queries.list_events(
        db, q=q, year=year, limit=limit, after=decode_cursor(cursor, 3)
    )
    return EventPage(
        items=[
            EventSummary(
                id=e.id, code=e.code, year=e.year, name=e.name, country=e.country, race_count=n
            )
            for e, n in rows
        ],
        next_cursor=encode_cursor(next_key) if next_key else None,
    )


class RaceSummary(Schema):
    id: int
    code: str
    name: str
    distance_km: float | None
    elevation_gain_m: int | None
    elevation_loss_m: int | None
    start_at: datetime | None
    # IANA zone; null means start_at is the local wall-clock time (render it as UTC).
    time_zone: str | None
    # False when the race's splits don't add up (garbled passages); null without splits.
    is_coherent: bool | None
    runners: int
    finishers: int


class EventDetail(EventOut):
    races: list[RaceSummary]


def _km(value: object) -> float | None:
    return float(value) if value is not None else None  # type: ignore[arg-type]


@router.get("/events/{event_id}")
def get_event(event_id: int, db: SessionDep) -> EventDetail:
    event = queries.get_event(db, event_id)
    races = [
        RaceSummary(
            id=race.id,
            code=race.code,
            name=race.name,
            distance_km=_km(race.distance_km),
            elevation_gain_m=race.elevation_gain_m,
            elevation_loss_m=race.elevation_loss_m,
            start_at=race.start_at,
            time_zone=race.time_zone,
            is_coherent=race.is_coherent,
            runners=runners,
            finishers=finishers,
        )
        for race, runners, finishers in queries.event_races(db, event_id)
    ]
    return EventDetail(
        id=event.id,
        code=event.code,
        year=event.year,
        name=event.name,
        country=event.country,
        races=races,
    )


class ControlPointOut(Schema):
    id: int
    seq: int
    code: str
    name: str | None
    distance_km: float | None
    elevation_gain_m: int | None
    elevation_loss_m: int | None


class RaceDetail(Schema):
    id: int
    code: str
    name: str
    event: EventOut
    distance_km: float | None
    elevation_gain_m: int | None
    elevation_loss_m: int | None
    start_at: datetime | None
    # IANA zone; null means start_at is the local wall-clock time (render it as UTC).
    time_zone: str | None
    is_coherent: bool | None
    control_points: list[ControlPointOut]


class RaceRef(Schema):
    race_id: int
    event_id: int


@router.get("/races/lookup")
def lookup_race(
    db: SessionDep,
    event: Annotated[str, Query(max_length=100)],
    year: Annotated[int, Query(ge=1990, le=2100)],
    race: Annotated[str, Query(max_length=100)],
) -> RaceRef:
    """Resolve an old Streamlit deep link (`?event=&year=&race=`)."""
    found = queries.find_race(db, event_code=event, year=year, race_code=race)
    return RaceRef(race_id=found.id, event_id=found.event_id)


@router.get("/races/{race_id}")
def get_race(race_id: int, db: SessionDep) -> RaceDetail:
    race, event, points = queries.get_race(db, race_id)
    return RaceDetail(
        id=race.id,
        code=race.code,
        name=race.name,
        event=EventOut.model_validate(event),
        distance_km=_km(race.distance_km),
        elevation_gain_m=race.elevation_gain_m,
        elevation_loss_m=race.elevation_loss_m,
        start_at=race.start_at,
        time_zone=race.time_zone,
        is_coherent=race.is_coherent,
        control_points=[
            ControlPointOut(
                id=cp.id,
                seq=cp.seq,
                code=cp.code,
                name=cp.name,
                distance_km=_km(cp.distance_km),
                elevation_gain_m=cp.elevation_gain_m,
                elevation_loss_m=cp.elevation_loss_m,
            )
            for cp in points
        ],
    )


class Runners(Schema):
    """One list per attribute, all in the same runner order (fastest first)."""

    id: list[int]
    bib: list[str]
    surname: list[str | None]
    name: list[str | None]
    sex: list[str | None]
    category: list[str | None]
    position: list[int | None]
    sex_position: list[int | None]
    category_position: list[int | None]
    status: list[ResultStatus]
    finish_seconds: list[int | None]
    # How long after the official start the runner's wave left (null: no wave start).
    wave_offset_seconds: list[int | None]


class RaceResults(Schema):
    race_id: int
    control_point_ids: list[int]
    runners: Runners
    # splits[cp][runner]: elapsed seconds since the official start; null when unknown.
    splits: list[list[int | None]]
    # interpolated[cp][runner]: the split was estimated between two recorded passages.
    interpolated: list[list[bool]]


@router.get("/races/{race_id}/results")
def race_results(race_id: int, db: SessionDep) -> RaceResults:
    _, _, points = queries.get_race(db, race_id)
    table = queries.race_table(db, race_id, points)
    runners = table.runners
    return RaceResults(
        race_id=race_id,
        control_point_ids=table.control_point_ids,
        runners=Runners(
            id=[r.id for r in runners],
            bib=[r.bib for r in runners],
            surname=[r.surname for r in runners],
            name=[r.name for r in runners],
            sex=[r.sex for r in runners],
            category=[r.category for r in runners],
            position=[r.position for r in runners],
            sex_position=[r.sex_position for r in runners],
            category_position=[r.category_position for r in runners],
            status=[r.status for r in runners],
            finish_seconds=[r.finish_seconds for r in runners],
            wave_offset_seconds=table.wave_offsets,
        ),
        splits=table.splits,
        interpolated=table.interpolated,
    )


class Quantiles(Schema):
    p10: float
    p25: float
    p50: float
    p75: float
    p90: float


class ControlPointStats(Schema):
    control_point_id: int
    runners: int
    elapsed_seconds: Quantiles | None
    # Pace on the leg arriving at this control point, seconds per km.
    pace_seconds_per_km: Quantiles | None


class RaceStats(Schema):
    race_id: int
    finishers: int
    control_points: list[ControlPointStats]


def _quantiles(values: list[float] | None) -> Quantiles | None:
    if values is None:
        return None
    return Quantiles(p10=values[0], p25=values[1], p50=values[2], p75=values[3], p90=values[4])


@router.get("/races/{race_id}/stats")
def race_stats(race_id: int, db: SessionDep) -> RaceStats:
    """Field statistics from finishers' recorded passages (never interpolated values)."""
    _, _, points = queries.get_race(db, race_id)
    table = queries.race_table(db, race_id, points)
    finishers = [k for k, r in enumerate(table.runners) if r.status is ResultStatus.FINISHED]
    recorded = [[column[k] for k in finishers] for column in table.recorded]
    stats = leg_stats([_km(cp.distance_km) for cp in points], recorded)
    return RaceStats(
        race_id=race_id,
        finishers=len(finishers),
        control_points=[
            ControlPointStats(
                control_point_id=cp.id,
                runners=s.runners,
                elapsed_seconds=_quantiles(s.elapsed),
                pace_seconds_per_km=_quantiles(s.pace),
            )
            for cp, s in zip(points, stats, strict=True)
        ],
    )


class SearchHit(Schema):
    result_id: int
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


class SearchResults(Schema):
    items: list[SearchHit]


@router.get("/results/search")
def search_results(
    db: SessionDep,
    q: Annotated[str, Query(min_length=2, max_length=100)],
    limit: Limit = 50,
) -> SearchResults:
    rows = queries.search_results(db, q=q, limit=limit)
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
                distance_km=_km(race.distance_km),
                elevation_gain_m=race.elevation_gain_m,
            )
            for result, race, event, _ in rows
        ]
    )


class ObjectiveRequest(Schema):
    finish_seconds: Annotated[int, Field(gt=0, le=14 * 24 * 3600)]


class ObjectivePointOut(Schema):
    control_point_id: int
    # The reference runner's split scaled to the requested finish time: the target.
    target_elapsed_seconds: int
    # The reference runner's split and leg paces (s/km; normalised: per km + D+/100).
    elapsed_seconds: int
    pace_seconds_per_km: float | None
    normalised_pace: float | None
    # The same, averaged over the runners around the reference.
    mean_elapsed_seconds: int
    mean_pace_seconds_per_km: float | None
    mean_normalised_pace: float | None


class ObjectiveReference(Schema):
    result_id: int
    bib: str
    surname: str | None
    name: str | None
    position: int | None
    finish_seconds: int | None


class ObjectiveOut(Schema):
    race_id: int
    finish_seconds: int
    reference: ObjectiveReference
    neighbours: int
    # Control points nobody passed are left out.
    control_points: list[ObjectivePointOut]


@router.post("/races/{race_id}/objective")
def race_objective(race_id: int, body: ObjectiveRequest, db: SessionDep) -> ObjectiveOut:
    """Target splits for a finish time, from the finishers closest to it."""
    _, _, points = queries.get_race(db, race_id)
    plan = queries.objective_plan(db, race_id, points, body.finish_seconds)
    ref = plan.reference
    # Scale the reference runner's splits so they end exactly at the requested time.
    ref_finish = plan.points[-1].elapsed_seconds if plan.points else 0
    scale = body.finish_seconds / ref_finish if ref_finish > 0 else 1.0
    return ObjectiveOut(
        race_id=race_id,
        finish_seconds=body.finish_seconds,
        reference=ObjectiveReference(
            result_id=ref.id,
            bib=ref.bib,
            surname=ref.surname,
            name=ref.name,
            position=ref.position,
            finish_seconds=ref.finish_seconds,
        ),
        neighbours=plan.neighbours,
        control_points=[
            ObjectivePointOut(
                **vars(p),
                target_elapsed_seconds=round(p.elapsed_seconds * scale),
            )
            for p in plan.points
        ],
    )
