from datetime import timedelta

import pytest

from mltrail.domain.exceptions import ValidationFailed
from mltrail.domain.timefmt import (
    format_duration,
    parse_duration,
    parse_weekday_time,
    weekday_labels,
)


@pytest.mark.parametrize(
    ("text", "seconds"),
    [
        ("27:41:05", 99665),
        ("1:30:00", 5400),
        ("01:30:00", 5400),
        ("0:04:20", 260),
        ("1:30", 5400),  # LiveTrail without seconds
        ("63:45:20", 229520),
        ("3 days, 1:30:00", 264600),
        ("1 day, 0:00:01", 86401),
        ("-1 day, 23:30:00", -1800),  # str(timedelta(seconds=-1800)), a wave start
        ("-00:30:00", -1800),
        (" 7:30:01 ", 27001),
    ],
)
def test_parse_duration(text: str, seconds: int) -> None:
    assert parse_duration(text) == seconds


@pytest.mark.parametrize("seconds", [0, 59, 3600, 99665, 3 * 86400 + 5, 1_000_000])
def test_parse_reads_timedelta_strings(seconds: int) -> None:
    assert parse_duration(str(timedelta(seconds=seconds))) == seconds


@pytest.mark.parametrize(
    "text", ["", "invalid time", "12", "1:60:00", "1:00:61", "a:bb:cc", "1.5:00"]
)
def test_parse_rejects_garbage(text: str) -> None:
    with pytest.raises(ValidationFailed):
        parse_duration(text)


@pytest.mark.parametrize(
    ("seconds", "text"),
    [(0, "00:00:00"), (37845, "10:30:45"), (229520, "63:45:20"), (-1800, "-00:30:00")],
)
def test_format_duration(seconds: int, text: str) -> None:
    assert format_duration(seconds) == text


@pytest.mark.parametrize("seconds", [-90061, -1, 0, 1, 59, 3599, 86399, 86400, 99665, 360000])
def test_round_trip(seconds: int) -> None:
    assert parse_duration(format_duration(seconds)) == seconds


def test_weekday_labels_start_on_race_day() -> None:
    assert weekday_labels(1)[:2] == ["Lu.", "Ma."]
    assert weekday_labels(5) == ["Ve.", "Sa.", "Di.", "Lu.", "Ma.", "Me.", "Je."]


def test_parse_weekday_time() -> None:
    # Ported from the legacy Results.clean_days test.
    days = ["Ve.", "Sa."]
    cells = {
        "Ve. 23:51": 23 * 3600 + 51 * 60,
        "Sa. 01:36": 25 * 3600 + 36 * 60,
        "Sa. 01:35\nSa.01:37": 25 * 3600 + 35 * 60,  # duplicate passage: keep the first
        "Sa. 02:49": 26 * 3600 + 49 * 60,
    }
    for cell, seconds in cells.items():
        assert parse_weekday_time(cell, days) == seconds


def test_parse_weekday_time_no_passage() -> None:
    assert parse_weekday_time(".", ["Ve."]) is None
