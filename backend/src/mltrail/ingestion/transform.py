"""From LiveTrail's pages to the rows of one race (no I/O).

Replaces the CSV round trip of the legacy loaders (CSV_to_DB_results, CSV_to_DB_timing_points):

- Passages are LiveTrail clock times (time of day). They become elapsed seconds since the
  official start, unwrapping midnight crossings like ``mltrail.domain.results`` does; then,
  as the legacy loader did for timed starts, seconds since the runner's own start (finish
  times stay gun times).
- Only recorded passages are stored, for every runner (the legacy loader kept finishers
  only and stored interpolated times); the results table interpolates gaps when it reads
  them. Negative elapsed times (a passage before the gun) are dropped, as the SQLite import
  drops the legacy "no passage" sentinels.
- Sex comes from the category suffix with the legacy rules (``update_category``).
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime

from mltrail.db.models import ResultStatus
from mltrail.domain.exceptions import DomainError, ValidationFailed
from mltrail.domain.results import WRAP_THRESHOLD_SECONDS
from mltrail.domain.timefmt import DAY_SECONDS, parse_duration
from mltrail.ingestion.livetrail import CoursePoint, ResultRow, Start

HALF_DAY = DAY_SECONDS // 2


class ImportFailed(DomainError):
    """The race can't be imported as LiveTrail publishes it. The message is user-safe."""

    status = 422


@dataclass(frozen=True)
class RunnerRecord:
    bib: str
    surname: str | None
    name: str | None
    category: str | None
    sex: str | None
    position: int | None
    status: ResultStatus
    # Gun time, like the legacy results table.
    finish_seconds: int | None
    # When the runner crossed the start line after the gun (a later wave), in seconds.
    wave_offset_seconds: int | None
    # Seconds from the runner's own start at each control point; None where not recorded.
    elapsed: list[int | None]


@dataclass(frozen=True)
class RaceRecord:
    points: list[CoursePoint]
    start_at: datetime | None
    runners: list[RunnerRecord]
    warnings: list[str] = field(default_factory=list)

    @property
    def passages(self) -> int:
        return sum(e is not None for r in self.runners for e in r.elapsed)


def sex_from_category(category: str | None) -> str | None:
    """Legacy ``update_category``: "...H"/"...M" is Male, "...F"/"...D"/"...W" Female."""
    if not category:
        return None
    lower, upper = category.lower(), category.upper().rstrip()
    if "mx" in lower or "mi" in lower:
        return "Mixed"
    if upper.endswith(("H", "M")):
        return "Male"
    if upper.endswith(("F", "D", "W")):
        return "Female"
    return None


def clock_seconds(text: str) -> int | None:
    """Seconds since midnight of a LiveTrail passage ("06:00:13"); None if there is none."""
    text = text.strip().split(".", maxsplit=1)[0]
    if not text or not text[0].isdigit():
        return None
    try:
        return parse_duration(text)
    except ValidationFailed:
        return None


def start_at(start: Start | None) -> datetime | None:
    """The official start as wall-clock time stored as UTC (as the SQLite import does)."""
    if start is None or not start.date or not start.time:
        return None
    seconds = clock_seconds(start.time)
    try:
        day = date.fromisoformat(start.date)
    except ValueError:
        return None
    if seconds is None:
        return None
    hours, rest = divmod(seconds % DAY_SECONDS, 3600)
    return datetime(day.year, day.month, day.day, hours, rest // 60, rest % 60, tzinfo=UTC)


def _as_int(value: str | None) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except ValueError:
        return None


def passage_columns(points: Sequence[CoursePoint], rows: Sequence[ResultRow]) -> dict[str, int]:
    """Which control point (index) each passage id of the results table belongs to.

    By id when the course gives ids ("00" in the results is "0" on the course); otherwise in
    order, like the legacy loader, which also allowed the start point to have no column.
    """
    columns = list(dict.fromkeys(k for r in rows for k in r.passages))
    by_id = {_as_int(p.idpt): k for k, p in enumerate(points)}
    if None not in by_id and all(_as_int(c) in by_id for c in columns):
        return {c: by_id[_as_int(c)] for c in columns}
    indexes = list(range(len(points)))
    if len(columns) + 1 == len(points):
        start = min(indexes, key=lambda k: points[k].distance_km)
        if points[start].distance_km >= 1:
            raise ImportFailed("The results table doesn't match the course.")
        indexes.remove(start)
    if len(columns) > len(indexes):
        raise ImportFailed("The results table doesn't match the course.")
    return dict(zip(columns, indexes, strict=False))


def elapsed_times(
    clock: Sequence[int | None], offset: int, *, starts_at_line: bool
) -> list[int | None]:
    """Elapsed seconds since the official start from one runner's clock times.

    A backward step of an hour or more is a midnight crossing; a smaller one is clamped to
    the previous passage (as ``domain.results.unwrap_midnight``). Gaps are left as they are.
    """
    out: list[int | None] = [None] * len(clock)
    previous: int | None = None
    shift = 0
    for k, value in enumerate(clock):
        if value is None:
            continue
        elapsed = value - offset + shift
        if previous is None:
            if k == 0 and starts_at_line:
                # At the start line: within half a day of the gun, either side of midnight.
                while elapsed > HALF_DAY:
                    elapsed -= DAY_SECONDS
                    shift -= DAY_SECONDS
            while elapsed < -HALF_DAY:
                elapsed += DAY_SECONDS
                shift += DAY_SECONDS
        else:
            while elapsed <= previous - WRAP_THRESHOLD_SECONDS:
                elapsed += DAY_SECONDS
                shift += DAY_SECONDS
            elapsed = max(elapsed, previous)
        out[k] = elapsed
        previous = elapsed
    return out


def own_start_times(
    gun: Sequence[int | None], *, starts_at_line: bool
) -> tuple[list[int | None], int | None]:
    """Passages relative to the runner's own start passage, and that start's offset.

    As the legacy loader did when the start was timed (``Results(waves=True)``): splits are
    chip times, so segment features add up, while the finish time stays the gun time. The
    offset is kept as the result's ``wave_offset_seconds``. Negative times are dropped.
    """
    start = gun[0] if starts_at_line and gun else None
    shifted = [e - start if e is not None and start is not None else e for e in gun]
    wave_offset = start if start is not None and start > 0 else None
    return [e if e is not None and e >= 0 else None for e in shifted], wave_offset


_DIGITS = re.compile(r"\d+")


def build_race(
    points: Sequence[CoursePoint], rows: Sequence[ResultRow], start: Start | None
) -> RaceRecord:
    if not points:
        raise ImportFailed("LiveTrail has no course for this race.")
    warnings: list[str] = []
    columns = passage_columns(points, rows)
    clocks: list[tuple[ResultRow, list[int | None]]] = []
    unreadable = 0
    seen: set[str] = set()
    for row in rows:
        bib = row.bib.strip()
        if not bib or bib in seen:
            warnings.append(f"Skipped a result with an empty or repeated bib ({bib or '-'}).")
            continue
        seen.add(bib)
        clock: list[int | None] = [None] * len(points)
        for key, text in row.passages.items():
            value = clock_seconds(text)
            if value is None and text.strip():
                unreadable += 1
            clock[columns[key]] = value
        clocks.append((row, clock))
    if unreadable:
        warnings.append(f"{unreadable} passage times could not be read and were skipped.")

    offset = clock_seconds(start.time) if start is not None and start.time else None
    if offset is None:
        # No start time on the runner card: the first passage at the start line stands in.
        firsts = [c[0] for _, c in clocks if c[0] is not None] or [
            next(v for v in c if v is not None) for _, c in clocks if any(v is not None for v in c)
        ]
        offset = min(firsts) if firsts else 0
        if firsts:
            warnings.append("LiveTrail gives no start time; the first start passage is used.")
    starts_at_line = points[0].distance_km < 1

    runners = []
    for row, clock in clocks:
        gun = elapsed_times(clock, offset, starts_at_line=starts_at_line)
        elapsed, wave_offset = own_start_times(gun, starts_at_line=starts_at_line)
        finish = gun[-1] if gun[-1] is not None and gun[-1] >= 0 else None
        finished = finish is not None and elapsed[-1] is not None
        category = row.category.strip() or None
        runners.append(
            RunnerRecord(
                bib=row.bib.strip(),
                surname=row.surname.strip() or None,
                name=row.name.strip() or None,
                category=category,
                sex=sex_from_category(category),
                position=int(row.position)
                if finished and _DIGITS.fullmatch(row.position)
                else None,
                status=ResultStatus.FINISHED if finished else ResultStatus.DNF,
                finish_seconds=finish if finished else None,
                wave_offset_seconds=wave_offset,
                elapsed=elapsed,
            )
        )
    return RaceRecord(
        points=list(points), start_at=start_at(start), runners=runners, warnings=warnings
    )
