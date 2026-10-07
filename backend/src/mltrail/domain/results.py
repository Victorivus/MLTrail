"""Race result analysis: clean split times, paces and objective splits (port of ``Results``).

Every frame has one row per runner (in the order given, fastest first) and one column per
control point, in course order. Values are whole seconds as floats, ``NaN`` where missing:

- *clock* times are seconds since midnight of the race's start day, as LiveTrail reports
  passages (they may exceed 24 h once a midnight crossing is unwrapped);
- *elapsed* times are seconds since the official start (``clock - offset``);
- paces are seconds per kilometre, *normalised* paces per effort-kilometre
  (km + D+/100).

Formatting is presentation and lives in the browser; :mod:`mltrail.domain.timefmt` converts
legacy text.
"""

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import NamedTuple

import numpy as np
import pandas as pd

from mltrail.domain.exceptions import ValidationFailed
from mltrail.domain.timefmt import DAY_SECONDS, parse_duration

# A genuine midnight crossing shows up as a ~22-24 h backward step; an interpolation glitch
# as seconds to minutes (trailnloue 2019 76km2j, 84th runner). Smaller steps are clamped.
WRAP_THRESHOLD_SECONDS = 3600

# Faster than road 5K world-record pace: always a timing artefact on trail.
PACE_ABSOLUTE_FLOOR_SECONDS_PER_KM = 120
# A segment more than ~3.3x faster than the runner's own median pace is a timing glitch
# (penyagolosa 2025 mim, bib 234: 2:24/km on 8.7 km / +461 m). Deliberately conservative.
PACE_RUNNER_CONSISTENCY_FACTOR = 0.3


class ControlPoint(NamedTuple):
    """Cumulative course position of a control point; ``loss_m`` is negative."""

    distance_km: float
    gain_m: int
    loss_m: int


def parse_time_table(frame: pd.DataFrame) -> pd.DataFrame:
    """Legacy text times (``"7:30:01"``, ``"1 day, 0:10:00"``, ``""``) to float seconds."""

    def cell(value: object) -> float:
        if isinstance(value, str) and value not in ("", "nan"):
            return float(parse_duration(value))
        return math.nan

    return frame.map(cell).astype(float)


def whole_seconds(frame: pd.DataFrame) -> pd.DataFrame:
    """Floor to whole seconds, as the legacy ``str(timedelta)`` round trip did.

    Rounding to microseconds first mirrors ``timedelta``'s own precision.
    """
    return frame.round(6) // 1


def unwrap_midnight(values: Sequence[float]) -> list[float]:
    """Make one runner's clock times non-decreasing.

    A backward step of at least :data:`WRAP_THRESHOLD_SECONDS` is a midnight crossing (add a
    day to it and every later point); a smaller one is clamped to the previous point.
    """
    out = list(values)
    for k in range(1, len(out)):
        if out[k] >= out[k - 1]:
            continue
        if out[k - 1] - out[k] >= WRAP_THRESHOLD_SECONDS:
            for j in range(k, len(out)):
                out[j] += DAY_SECONDS
        else:
            out[k] = out[k - 1]
    return out


@dataclass(frozen=True)
class CleanTimes:
    clock: pd.DataFrame
    # True where the time was missing and has been interpolated.
    interpolated: pd.DataFrame
    # The input control points minus those nobody passed.
    control_points: dict[str, ControlPoint]


def clean_times(clock: pd.DataFrame, control_points: Mapping[str, ControlPoint]) -> CleanTimes:
    """Drop non-finishers and dead control points, fill gaps, unwrap midnight.

    - Runners without a time at the last control point did not finish and are dropped.
    - A control point no runner has a time for (other than the finish) is dropped from both
      the frame and the control points, rather than inventing times for it (mut 2023).
    - Remaining gaps are interpolated linearly along the runner's row, so consecutive gaps
      get distinct times (penyagolosa 2022 mim).
    """
    finished = clock[clock.iloc[:, -1].notna()]
    dead = [c for c in finished.columns[:-1] if finished[c].isna().all()]
    finished = finished.drop(columns=dead)
    points = {name: cp for name, cp in control_points.items() if name not in dead}
    interpolated = finished.isna()
    filled = whole_seconds(
        finished.interpolate(method="linear", axis="columns", limit_direction="both")
    )
    unwrapped = pd.DataFrame(
        [unwrap_midnight(row) for row in filled.itertuples(index=False)],
        index=filled.index,
        columns=filled.columns,
        dtype=float,
    )
    return CleanTimes(clock=unwrapped, interpolated=interpolated, control_points=points)


def wave_times(clock: pd.DataFrame) -> pd.DataFrame:
    """Elapsed times from each runner's own start (the first column), for wave starts."""
    first = clock.columns[0]
    return clock.sub(clock[first], axis=0)


def distance_deltas(control_points: Mapping[str, ControlPoint]) -> dict[str, ControlPoint]:
    """Distance, D+ and D- of the leg ending at each control point."""
    deltas: dict[str, ControlPoint] = {}
    prev: ControlPoint | None = None
    for name, cp in control_points.items():
        if prev is None:
            deltas[name] = cp
        else:
            deltas[name] = ControlPoint(
                cp.distance_km - prev.distance_km, cp.gain_m - prev.gain_m, cp.loss_m - prev.loss_m
            )
        prev = cp
    return deltas


def time_deltas(
    clock: pd.DataFrame, control_points: Mapping[str, ControlPoint], offset: int
) -> pd.DataFrame:
    """Time of each leg. The first leg starts at ``offset``; NaN if the first point is the start."""
    out = pd.DataFrame(index=clock.index, dtype=float)
    prev: str | None = None
    for name, cp in control_points.items():
        if prev is not None:
            out[name] = clock[name] - clock[prev]
        elif cp.distance_km > 0.0:
            out[name] = clock[name] - offset
        else:
            out[name] = math.nan
        prev = name
    return out


def clamp_aberrant_paces(paces: pd.DataFrame) -> pd.DataFrame:
    """Blank paces that are physically impossible or wildly inconsistent with the runner."""
    if paces.empty:
        return paces
    consistency_floor = paces.median(axis=1, skipna=True) * PACE_RUNNER_CONSISTENCY_FACTOR
    # The stricter of the two floors per runner; a runner without a median gets the absolute one.
    floor = consistency_floor.where(
        consistency_floor > PACE_ABSOLUTE_FLOOR_SECONDS_PER_KM,
        other=PACE_ABSOLUTE_FLOOR_SECONDS_PER_KM,
    )
    return paces.mask(paces.lt(floor, axis=0))


def paces(
    clock: pd.DataFrame, control_points: Mapping[str, ControlPoint], offset: int
) -> pd.DataFrame:
    """Seconds per km of each leg, with aberrant legs replaced by their neighbours."""
    return _paces(clock, control_points, offset, normalised=False)


def normalised_paces(
    clock: pd.DataFrame, control_points: Mapping[str, ControlPoint], offset: int
) -> pd.DataFrame:
    """Seconds per effort-km (km + D+/100) of each leg; descent is ignored, as before."""
    return _paces(clock, control_points, offset, normalised=True)


def _paces(
    clock: pd.DataFrame,
    control_points: Mapping[str, ControlPoint],
    offset: int,
    *,
    normalised: bool,
) -> pd.DataFrame:
    rows = clock.dropna()
    out = pd.DataFrame(index=rows.index, dtype=float)
    prev_name: str | None = None
    prev = ControlPoint(0.0, 0, 0)
    for name, cp in control_points.items():
        if prev_name is None:
            seconds = rows[name] - offset
            distance = cp.distance_km
            gain = cp.gain_m
        else:
            seconds = rows[name] - rows[prev_name]
            distance = cp.distance_km - prev.distance_km
            gain = cp.gain_m - prev.gain_m
        effort = distance + gain / 100 if normalised else distance
        # A start line at km 0 has no pace; it is back-filled from the first leg below.
        if (prev_name is None and cp.distance_km <= 0.0) or effort == 0:
            out[name] = math.nan
        else:
            out[name] = (seconds / effort).round(6) // 1
        prev_name, prev = name, cp
    return clamp_aberrant_paces(out).ffill(axis="columns").bfill(axis="columns")


def pace_stats(paces: pd.DataFrame, n1: int = 4, n2: int = 20) -> pd.DataFrame:
    """Fastest leg pace, the winner's, and the mean of the first ``n1`` and ``n2`` runners."""
    rows = [paces.min(), paces.head(1).min(), paces.head(n1).mean(), paces.head(n2).mean()]
    stats = pd.DataFrame(rows, index=["mins", "first", f"mean_{n1}", f"mean_{n2}"])
    return pd.DataFrame(np.trunc(stats.to_numpy()), index=stats.index, columns=stats.columns)


def closest_finisher(elapsed: pd.DataFrame, finish_seconds: int) -> int:
    """Row position of the runner whose finish is closest to ``finish_seconds`` (first on ties)."""
    if elapsed.empty:
        raise ValidationFailed("There are no finishers to compare with.")
    gaps = (elapsed.iloc[:, -1] - finish_seconds).abs().to_numpy()
    return int(np.argmin(gaps))


def window_mean(frame: pd.DataFrame, position: int, n: int = 5) -> pd.Series:
    """Truncated column means over ``n - 1`` runners around ``position``.

    The window is ``[position - ceil((n-1)/2), position + (n-1)//2)``, as in the legacy app,
    except that it starts at 0 instead of wrapping around to the slowest runners.
    """
    k = n - 1
    start = max(position - (k - k // 2), 0)
    window = frame.iloc[start : position + k // 2]
    if window.empty:
        raise ValidationFailed("Not enough runners around the objective.")
    means = window.mean()
    return pd.Series(np.trunc(means.to_numpy()), index=means.index)


@dataclass(frozen=True)
class RaceAnalysis:
    offset: int
    control_points: dict[str, ControlPoint]
    clock: pd.DataFrame
    interpolated: pd.DataFrame
    elapsed: pd.DataFrame
    # Elapsed from each runner's own start when the race has waves, else ``elapsed``.
    real: pd.DataFrame
    time_deltas: pd.DataFrame
    distance_deltas: dict[str, ControlPoint]
    paces: pd.DataFrame
    paces_norm: pd.DataFrame


def analyse_race(
    clock: pd.DataFrame,
    control_points: Mapping[str, ControlPoint],
    offset: int,
    *,
    waves: bool = False,
) -> RaceAnalysis:
    """Everything the results page shows for a race.

    ``clock`` columns must match ``control_points`` in order; ``offset`` is the official start
    as seconds since midnight. With ``waves`` the first column is each runner's own start.
    """
    if list(clock.columns) != list(control_points):
        raise ValidationFailed("Times and control points do not match.")
    cleaned = clean_times(clock, control_points)
    points, times = cleaned.control_points, cleaned.clock
    elapsed = times - offset
    return RaceAnalysis(
        offset=offset,
        control_points=points,
        clock=times,
        interpolated=cleaned.interpolated,
        elapsed=elapsed,
        real=wave_times(times) if waves else elapsed,
        time_deltas=time_deltas(times, points, offset),
        distance_deltas=distance_deltas(points),
        paces=paces(times, points, offset),
        paces_norm=normalised_paces(times, points, offset),
    )


@dataclass(frozen=True)
class Objective:
    """Target splits for a finish time, from the closest finisher and their neighbours."""

    position: int
    elapsed: pd.Series
    paces: pd.Series
    paces_norm: pd.Series
    mean_elapsed: pd.Series
    mean_paces: pd.Series
    mean_paces_norm: pd.Series


def objective(analysis: RaceAnalysis, finish_seconds: int, n: int = 5) -> Objective:
    position = closest_finisher(analysis.elapsed, finish_seconds)
    return Objective(
        position=position,
        elapsed=analysis.elapsed.iloc[position],
        paces=analysis.paces.iloc[position],
        paces_norm=analysis.paces_norm.iloc[position],
        mean_elapsed=window_mean(analysis.elapsed, position, n),
        mean_paces=window_mean(analysis.paces, position, n),
        mean_paces_norm=window_mean(analysis.paces_norm, position, n),
    )
