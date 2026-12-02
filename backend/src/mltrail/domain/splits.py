"""Split tables for the results view: filling gaps between recorded passages, and stats."""

import itertools
import math
from collections.abc import Sequence
from dataclasses import dataclass

Row = list[int | None]

QUANTILES = (0.1, 0.25, 0.5, 0.75, 0.9)


def fill_interior_gaps(row: Sequence[int | None]) -> tuple[Row, list[bool]]:
    """Linearly interpolate missing passages that lie between two recorded ones.

    Positions are evenly spaced, as in the legacy results page. Gaps before the first or
    after the last recorded passage stay empty: the runner hadn't started or had stopped.
    Interpolated values are floored to whole seconds.
    """
    filled: Row = list(row)
    interpolated = [False] * len(row)
    known = [i for i, v in enumerate(row) if v is not None]
    for left, right in itertools.pairwise(known):
        start, end = row[left] or 0, row[right] or 0  # never None: both are recorded
        span = right - left
        for k in range(left + 1, right):
            filled[k] = math.floor(start + (end - start) * (k - left) / span)
            interpolated[k] = True
    return filled, interpolated


def quantiles(values: Sequence[float]) -> list[float] | None:
    """The QUANTILES of values (linear interpolation, like numpy's default), or None."""
    data = sorted(values)
    if not data:
        return None
    out = []
    for q in QUANTILES:
        position = q * (len(data) - 1)
        low = math.floor(position)
        high = min(low + 1, len(data) - 1)
        out.append(data[low] + (data[high] - data[low]) * (position - low))
    return out


@dataclass(frozen=True)
class LegStats:
    runners: int
    elapsed: list[float] | None
    pace: list[float] | None


def leg_stats(
    distances_km: Sequence[float | None], splits: Sequence[Sequence[int | None]]
) -> list[LegStats]:
    """Per control point: how many runners passed, and quantiles of elapsed time and of the
    pace (s/km) on the leg arriving there.

    `splits[cp][runner]` are elapsed seconds; pass recorded passages only, so statistics
    aren't drawn from interpolated values.
    """
    stats = []
    for cp, column in enumerate(splits):
        elapsed = [v for v in column if v is not None]
        paces = []
        if cp > 0:
            here, before = distances_km[cp], distances_km[cp - 1]
            if here is not None and before is not None and here > before:
                for now, prev in zip(column, splits[cp - 1], strict=True):
                    if now is not None and prev is not None and now >= prev:
                        paces.append((now - prev) / (here - before))
        stats.append(LegStats(len(elapsed), quantiles(elapsed), quantiles(paces)))
    return stats
