"""Conversion between integer seconds and the text times found in legacy data.

The domain works in integer seconds; text only exists at the edges (LiveTrail pages, the
SQLite export, CSV downloads). Formats seen in the legacy app:

- ``H:MM:SS`` / ``HH:MM:SS``, hours may exceed 24 (``27:41:05``);
- ``H:MM`` (LiveTrail without seconds);
- ``str(timedelta)`` day overflow: ``1 day, 3:00:00``, ``-1 day, 23:30:00``;
- weekday-prefixed clock times (``Sa. 01:36``) relative to the race's start day.
"""

import re
from collections.abc import Sequence

from mltrail.domain.exceptions import ValidationFailed

DAY_SECONDS = 24 * 3600

# French weekday abbreviations used by LiveTrail, Monday first.
WEEKDAYS = ("Lu.", "Ma.", "Me.", "Je.", "Ve.", "Sa.", "Di.")

_DURATION = re.compile(
    r"(?:(?P<days>-?\d+) days?, )?(?P<sign>-)?(?P<h>\d+):(?P<m>\d{1,2})(?::(?P<s>\d{1,2}))?"
)


def parse_duration(text: str) -> int:
    """Seconds in a legacy time string, e.g. ``"27:41:05" -> 99665``."""
    match = _DURATION.fullmatch(text.strip())
    if match is None:
        raise ValidationFailed(f"Not a duration: {text!r}")
    minutes, seconds = int(match["m"]), int(match["s"] or 0)
    if minutes >= 60 or seconds >= 60:
        raise ValidationFailed(f"Not a duration: {text!r}")
    total = int(match["h"]) * 3600 + minutes * 60 + seconds
    if match["sign"]:
        total = -total
    return int(match["days"] or 0) * DAY_SECONDS + total


def format_duration(seconds: int) -> str:
    """``HH:MM:SS`` with hours past 24 (``99665 -> "27:41:05"``), as the legacy tables showed."""
    sign = "-" if seconds < 0 else ""
    hours, rest = divmod(abs(seconds), 3600)
    minutes, secs = divmod(rest, 60)
    return f"{sign}{hours:02d}:{minutes:02d}:{secs:02d}"


def weekday_labels(start_day: int) -> list[str]:
    """Weekday labels in race order; ``start_day`` is 1 for Monday, as LiveTrail's ``jd``."""
    return [WEEKDAYS[(start_day - 1 + j) % len(WEEKDAYS)] for j in range(len(WEEKDAYS))]


def parse_weekday_time(cell: str, days: Sequence[str]) -> int | None:
    """Seconds since midnight of the start day for a LiveTrail ``"Sa. 01:36"`` cell.

    ``days`` is the race's weekday order (see :func:`weekday_labels`). Returns ``None`` for
    LiveTrail's "no passage" markers. Port of ``Results.clean_days``, one cell at a time.
    """
    text = cell[:9] if "\n" in cell and len(cell) > 9 else cell
    first = days[0]
    if f"\n{first}" in text:
        text = text[4:9]
    if text == "." or ".\n." in text:
        return None
    text = text.replace(f"{first} ", "") + ":00"
    for index, day in enumerate(days[1:], start=1):
        if text.startswith(day):
            return parse_duration(text.replace(f"{day} ", "")) + index * DAY_SECONDS
    return parse_duration(text)
