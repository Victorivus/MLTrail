"""Read-side queries for events, races and results. Every query here is index-backed (04).

The catalog is public: rows a user made (results they added by hand, and their private race
and event) are left out of every query here, so they answer 404 like missing rows.
"""

import math
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any

import pandas as pd
from sqlalchemy import ColumnElement, Row, and_, func, literal, or_, select, text, tuple_
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from mltrail.db.models import (
    ControlPoint,
    DismissedSuggestion,
    Event,
    Race,
    Result,
    ResultStatus,
    TimingPoint,
    UserResult,
)
from mltrail.domain import results as analysis_mod
from mltrail.domain.exceptions import NotFound, ValidationFailed
from mltrail.domain.splits import fill_interior_gaps

# NAME_SEARCH_EXPR with qualified columns, so it works in joins; the planner matches it to
# the results_name_trgm index all the same.
name_search_expr = func.f_unaccent(
    func.lower(
        func.coalesce(Result.surname, literal(""))
        .concat(" ")
        .concat(func.coalesce(Result.name, literal("")))
    )
)


def public(row: type[Event] | type[Race] | type[Result]) -> ColumnElement[bool]:
    """Rows of the public (LiveTrail) catalog: no owner. See models.Source."""
    return row.owner_user_id.is_(None)


def _folded(text: str) -> Any:
    """Lower-cased, accent-free form of user input, as the name index stores names."""
    return func.f_unaccent(func.lower(literal(text)))


def list_events(
    db: Session,
    *,
    q: str | None,
    year: int | None,
    limit: int,
    after: list[Any] | None,
) -> tuple[Sequence[Row[Event, int]], list[Any] | None]:
    """Events, newest first, with race counts. Keyset-paginated on (year, name, id)."""
    race_count = (
        select(func.count()).where(Race.event_id == Event.id).correlate(Event).scalar_subquery()
    )
    statement = select(Event, race_count.label("race_count")).where(public(Event))
    if q:
        pattern = func.concat("%", _folded(q), "%")
        statement = statement.where(
            or_(func.f_unaccent(func.lower(Event.name)).like(pattern), Event.code.ilike(f"%{q}%"))
        )
    if year is not None:
        statement = statement.where(Event.year == year)
    if after is not None:
        last_year, last_name, last_id = after
        statement = statement.where(
            or_(
                Event.year < last_year,
                and_(Event.year == last_year, tuple_(Event.name, Event.id) > (last_name, last_id)),
            )
        )
    rows = db.execute(
        statement.order_by(Event.year.desc(), Event.name, Event.id).limit(limit + 1)
    ).all()
    page = rows[:limit]
    next_key = None
    if len(rows) > limit:
        last = page[-1][0]
        next_key = [last.year, last.name, last.id]
    return page, next_key


def event_years(db: Session) -> list[tuple[int, int]]:
    rows = db.execute(
        select(Event.year, func.count())
        .where(public(Event))
        .group_by(Event.year)
        .order_by(Event.year.desc())
    )
    return [(year, count) for year, count in rows]


PickerEdition = tuple[Event, list[tuple[Race, int]], list[int]]


def _offered() -> tuple[ColumnElement[bool], ...]:
    """Races a picker offers: public ones LiveTrail still lists."""
    return (public(Race), Race.withdrawn_at.is_(None))


def _edition_years(db: Session, codes: Iterable[str] | None = None) -> dict[str, list[int]]:
    """Per event code, the years of its public editions that have races, newest first."""
    has_races = select(Race.id).where(Race.event_id == Event.id, *_offered()).exists()
    statement = (
        select(Event.code, Event.year)
        .where(has_races, public(Event))
        .distinct()
        .order_by(Event.code, Event.year.desc())
    )
    if codes is not None:
        statement = statement.where(Event.code.in_(list(codes)))
    years: dict[str, list[int]] = {}
    for code, year in db.execute(statement):
        years.setdefault(code, []).append(year)
    return years


def _picker_rows(db: Session, editions: Any) -> list[tuple[Event, list[tuple[Race, int]]]]:
    """The given editions (a subquery of event ids) with their offered races, longest first,
    and how many of each race's control points have a distance and D+. Sorted by name."""
    # Only points with a distance and D+ count: they are what a prediction splits on.
    points = (
        select(ControlPoint.race_id, func.count().label("n"))
        .where(ControlPoint.distance_km.is_not(None), ControlPoint.elevation_gain_m.is_not(None))
        .group_by(ControlPoint.race_id)
        .subquery()
    )
    rows = db.execute(
        select(Event, Race, func.coalesce(points.c.n, 0))
        .join(editions, editions.c.id == Event.id)
        .join(Race, Race.event_id == Event.id)
        .outerjoin(points, points.c.race_id == Race.id)
        .where(*_offered())
        .order_by(
            Event.name,
            Event.code,
            Race.distance_km.desc().nulls_last(),
            Race.name,
            Race.id,
        )
    ).all()
    grouped: dict[int, tuple[Event, list[tuple[Race, int]]]] = {}
    for event, race, count in rows:
        grouped.setdefault(event.id, (event, []))[1].append((race, int(count)))
    return list(grouped.values())


def latest_editions(db: Session) -> list[PickerEdition]:
    """One entry per event code: its latest edition that has races, with those races and the
    years of all its editions that have races. Sorted by name.

    The code is stable across years, so this is the list a "which race are you preparing
    for" picker needs: no duplicate per year, and the newest course definition. Private
    (manual) events and races LiveTrail withdrew are left out.
    """
    has_races = select(Race.id).where(Race.event_id == Event.id, *_offered()).exists()
    latest = (
        select(Event.id)
        .where(has_races, public(Event))
        .ext(distinct_on(Event.code))
        .order_by(Event.code, Event.year.desc())
        .subquery()
    )
    years = _edition_years(db)
    return [(event, races, years[event.code]) for event, races in _picker_rows(db, latest)]


def picker_edition(db: Session, *, code: str, year: int) -> PickerEdition:
    """One edition of an event, as the picker shows it, for a year other than the latest."""
    # (code, year) is unique, so this is at most one event.
    edition = select(Event.id).where(Event.code == code, Event.year == year, public(Event))
    rows = _picker_rows(db, edition.subquery())
    if not rows:
        raise NotFound("No such edition.")
    event, races = rows[0]
    return event, races, _edition_years(db, [code]).get(code, [])


def get_event(db: Session, event_id: int) -> Event:
    event = db.scalar(select(Event).where(Event.id == event_id, public(Event)))
    if event is None:
        raise NotFound("No such event.")
    return event


def event_races(db: Session, event_id: int) -> list[Row[Race, int, int]]:
    """The event's races with runner and finisher counts, longest first."""
    runners = (
        select(func.count()).where(Result.race_id == Race.id).correlate(Race).scalar_subquery()
    )
    finishers = (
        select(func.count())
        .where(Result.race_id == Race.id, Result.status == ResultStatus.FINISHED)
        .correlate(Race)
        .scalar_subquery()
    )
    return list(
        db.execute(
            select(Race, runners.label("runners"), finishers.label("finishers"))
            .where(Race.event_id == event_id, public(Race))
            .order_by(Race.distance_km.desc().nulls_last(), Race.name)
        ).all()
    )


def get_race(db: Session, race_id: int) -> tuple[Race, Event, list[ControlPoint]]:
    row = db.execute(
        select(Race, Event)
        .join(Event, Event.id == Race.event_id)
        .where(Race.id == race_id, public(Race), public(Event))
    ).one_or_none()
    if row is None:
        raise NotFound("No such race.")
    race, event = row
    points = db.scalars(
        select(ControlPoint).where(ControlPoint.race_id == race_id).order_by(ControlPoint.seq)
    ).all()
    return race, event, list(points)


def find_race(db: Session, *, event_code: str, year: int, race_code: str) -> Race:
    """The race behind a legacy Streamlit link (?event=&year=&race=)."""
    race = db.scalar(
        select(Race)
        .join(Event, Event.id == Race.event_id)
        .where(
            Event.code == event_code,
            Event.year == year,
            Race.code == race_code,
            public(Event),
            public(Race),
        )
    )
    if race is None:
        raise NotFound("No such race.")
    return race


@dataclass(frozen=True)
class RaceTable:
    """Results in columns: one list per runner attribute, and `splits[cp][runner]`."""

    control_point_ids: list[int]
    runners: list[Result]
    splits: list[list[int | None]]
    interpolated: list[list[bool]]
    recorded: list[list[int | None]]
    wave_offsets: list[int | None]


def race_table(db: Session, race_id: int, points: list[ControlPoint]) -> RaceTable:
    runners = list(
        db.scalars(
            select(Result)
            .where(Result.race_id == race_id, public(Result))
            .order_by(
                Result.position.asc().nulls_last(),
                Result.finish_seconds.asc().nulls_last(),
                Result.bib,
            )
        ).all()
    )
    column = {cp.id: k for k, cp in enumerate(points)}
    row_of = {r.id: k for k, r in enumerate(runners)}
    recorded: list[list[int | None]] = [[None] * len(points) for _ in runners]
    passages = db.execute(
        select(
            TimingPoint.result_id, TimingPoint.control_point_id, TimingPoint.elapsed_seconds
        ).where(TimingPoint.control_point_id.in_(list(column)))
    )
    for result_id, cp_id, elapsed in passages:
        if result_id in row_of:
            recorded[row_of[result_id]][column[cp_id]] = elapsed

    by_cp: dict[str, list[list[Any]]] = defaultdict(lambda: [[] for _ in points])
    for row in recorded:
        filled, flags = fill_interior_gaps(row)
        for k in range(len(points)):
            by_cp["splits"][k].append(filled[k])
            by_cp["interpolated"][k].append(flags[k])
            by_cp["recorded"][k].append(row[k])

    # A runner's elapsed time at the start line is how late their wave left.
    starts_at_zero = bool(points) and float(points[0].distance_km or 0) == 0
    wave_offsets = [
        row[0] if starts_at_zero and row[0] not in (None, 0) else None for row in recorded
    ]
    return RaceTable(
        control_point_ids=[cp.id for cp in points],
        runners=runners,
        splits=by_cp["splits"],
        interpolated=by_cp["interpolated"],
        recorded=by_cp["recorded"],
        wave_offsets=wave_offsets,
    )


# Matches considered for ranking. A rare name has far fewer; a common one ("martin") has
# ~150k, where any 5,000 still hold plenty of perfect matches, and scoring them all took >1 s.
SEARCH_CANDIDATES = 5000
# Query words matched one by one; each adds a condition to the index scan.
SEARCH_WORDS = 5


def suggest_results(db: Session, *, user_id: int, limit: int) -> list[Row[Result, Race, Event]]:
    """Unclaimed results under exactly the name (accents and case aside) on the user's claims.

    Only claims with both a surname and a given name count, so a bare surname suggests nothing.
    Results the user dismissed ("Not me") are left out.
    """
    names = list(
        db.scalars(
            select(name_search_expr)
            .join(UserResult, UserResult.result_id == Result.id)
            .where(
                UserResult.user_id == user_id,
                Result.surname.is_not(None),
                Result.name.is_not(None),
            )
            .distinct()
        )
    )
    if not names:
        return []
    claimed = select(UserResult.result_id).where(UserResult.user_id == user_id)
    dismissed = select(DismissedSuggestion.result_id).where(DismissedSuggestion.user_id == user_id)
    return list(
        db.execute(
            select(Result, Race, Event)
            .join(Race, Race.id == Result.race_id)
            .join(Event, Event.id == Race.event_id)
            .where(
                name_search_expr.in_(names),
                Result.hidden.is_(False),
                public(Result),
                Result.id.not_in(claimed),
                Result.id.not_in(dismissed),
            )
            .order_by(Race.start_at.desc().nulls_last(), Event.year.desc(), Result.id)
            .limit(limit)
        ).all()
    )


def _search_words(q: str) -> list[str]:
    """The query's distinct words worth matching on their own: two or more characters, at
    least one of them a letter or digit, at most SEARCH_WORDS of them (the longest)."""
    words = dict.fromkeys(
        w
        for w in q.replace(",", " ").lower().split()
        if len(w) >= 2 and any(c.isalnum() for c in w)
    )
    return sorted(words, key=len, reverse=True)[:SEARCH_WORDS]


def search_results(db: Session, *, q: str, limit: int) -> list[Row[Result, Race, Event, float]]:
    """Accent- and typo-tolerant name search ("garcia jose", "Müller, Jan") on the trigram
    index, whatever the word order.

    Names are stored surname first, people often type the given name first, and word
    similarity matches the query against one contiguous part of the name, so the query is
    matched word by word: a name matches when every word does, and ranks by the mean of the
    words' similarities, then by how much of the whole name the query covers (``similarity``
    compares trigram sets, so order doesn't matter there either). Only when no name has every
    word (a word the name lacks, say) does the whole query match as before.

    Matches come from the GIN index (fast whether a name is rare or common; the per-word
    conditions combine into one index scan) and only a capped set of them is ranked. A GiST
    index can rank in index order, but was 10-20x slower for rare names; GIN plus the cap
    keeps every query measured under 100 ms on the full data.
    """
    whole = q.replace(",", " ").strip()
    words = _search_words(whole) or [whole]
    # The default (0.6) misses a one-letter typo in a short surname: "garsia" vs "garcia"
    # scores 0.43. Results are ranked by score, so the looser match only adds candidates.
    db.execute(text("SET LOCAL pg_trgm.word_similarity_threshold = 0.4"))
    every_word = [_folded(w).op("<%")(name_search_expr) for w in words]
    rows = _ranked_matches(db, words, whole, and_(*every_word), limit)
    if not rows and len(words) > 1:
        rows = _ranked_matches(db, words, whole, _folded(whole).op("<%")(name_search_expr), limit)
    return rows


def _ranked_matches(
    db: Session, words: list[str], whole: str, match: Any, limit: int
) -> list[Row[Result, Race, Event, float]]:
    score = sum(
        (func.word_similarity(_folded(w), name_search_expr) for w in words[1:]),
        func.word_similarity(_folded(words[0]), name_search_expr),
    ) / len(words)
    candidates = (
        select(
            Result.id,
            score.label("score"),
            func.similarity(_folded(whole), name_search_expr).label("coverage"),
        )
        .where(match, Result.hidden.is_(False), public(Result))
        .limit(SEARCH_CANDIDATES)
        .cte("candidates")
        .prefix_with("MATERIALIZED")
    )
    return list(
        db.execute(
            select(Result, Race, Event, candidates.c.score)
            .join(candidates, candidates.c.id == Result.id)
            .join(Race, Race.id == Result.race_id)
            .join(Event, Event.id == Race.event_id)
            .order_by(
                candidates.c.score.desc(),
                candidates.c.coverage.desc(),
                Event.year.desc(),
                Result.id,
            )
            .limit(limit)
        ).all()
    )


@dataclass(frozen=True)
class ObjectivePoint:
    control_point_id: int
    elapsed_seconds: int
    pace_seconds_per_km: float | None
    normalised_pace: float | None
    mean_elapsed_seconds: int
    mean_pace_seconds_per_km: float | None
    mean_normalised_pace: float | None


@dataclass(frozen=True)
class ObjectivePlan:
    reference: Result
    neighbours: int
    points: list[ObjectivePoint]


def objective_plan(
    db: Session, race_id: int, points: list[ControlPoint], finish_seconds: int, n: int = 5
) -> ObjectivePlan:
    """Target splits for a finish time: the closest finisher's, and the mean of the runners
    around them (port of the legacy Results objective)."""
    table = race_table(db, race_id, points)
    usable = [
        k
        for k, cp in enumerate(points)
        if cp.distance_km is not None and cp.elevation_gain_m is not None
    ]
    finishers = (
        [
            k
            for k, r in enumerate(table.runners)
            if r.status is ResultStatus.FINISHED and table.splits[usable[-1]][k] is not None
        ]
        if usable
        else []
    )
    if len(usable) < 2 or not finishers:
        raise ValidationFailed("This race has no finishers with split times to compare with.")
    names = [str(points[k].id) for k in usable]
    clock = pd.DataFrame(
        [[table.splits[c][r] for c in usable] for r in finishers],
        columns=names,
        dtype=float,
    )
    course = {
        str(points[k].id): analysis_mod.ControlPoint(
            float(points[k].distance_km or 0),
            points[k].elevation_gain_m or 0,
            -(points[k].elevation_loss_m or 0),
        )
        for k in usable
    }
    analysis = analysis_mod.analyse_race(clock, course, offset=0)
    plan = analysis_mod.objective(analysis, finish_seconds, n=n)

    def number(value: float) -> float | None:
        return None if value is None or math.isnan(value) else float(value)

    reference = table.runners[finishers[int(analysis.elapsed.index[plan.position])]]
    return ObjectivePlan(
        reference=reference,
        neighbours=n - 1,
        points=[
            ObjectivePoint(
                control_point_id=int(name),
                elapsed_seconds=int(plan.elapsed[name]),
                pace_seconds_per_km=number(plan.paces[name]),
                normalised_pace=number(plan.paces_norm[name]),
                mean_elapsed_seconds=int(plan.mean_elapsed[name]),
                mean_pace_seconds_per_km=number(plan.mean_paces[name]),
                mean_normalised_pace=number(plan.mean_paces_norm[name]),
            )
            for name in analysis.control_points
        ],
    )
