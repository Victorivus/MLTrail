from datetime import UTC, datetime

import pytest

from mltrail.ingestion.livetrail import CoursePoint, ResultRow, Start
from mltrail.ingestion.transform import (
    ImportFailed,
    build_race,
    clock_seconds,
    elapsed_times,
    own_start_times,
    passage_columns,
    sex_from_category,
    start_at,
)

H = 3600


def point(idpt: str | None, km: float) -> CoursePoint:
    return CoursePoint(idpt, f"cp{km}", None, km, 0, 0)


def row(passages: dict[str, str], bib: str = "1", n: str = "1", cat: str = "") -> ResultRow:
    return ResultRow(position=n, bib=bib, surname="X", name="Y", category=cat, passages=passages)


@pytest.mark.parametrize(
    ("category", "sex"),
    [
        ("MA30H", "Male"),
        ("SE M", "Male"),
        ("V1F", "Female"),
        ("SE D", "Female"),
        ("40-49 W", "Female"),
        ("Mx", "Mixed"),
        ("V1 Mixte", "Mixed"),
        ("ES", None),
        ("", None),
        (None, None),
    ],
)
def test_sex_from_the_category_suffix(category: str | None, sex: str | None) -> None:
    assert sex_from_category(category) == sex


def test_clock_times() -> None:
    assert clock_seconds("06:00:13") == 6 * H + 13
    assert clock_seconds("6:00") == 6 * H
    assert clock_seconds("06:00:00.000") == 6 * H
    assert clock_seconds("") is None
    assert clock_seconds("--:--") is None
    assert clock_seconds("25:99:00") is None


def test_start_is_wall_clock_time() -> None:
    assert start_at(Start("2024-02-24", "06:00:00.000", "1", "6")) == datetime(
        2024, 2, 24, 6, tzinfo=UTC
    )
    assert start_at(Start(None, "06:00:00", None, None)) is None
    assert start_at(None) is None


def test_elapsed_times_unwrap_midnight() -> None:
    clock = [18 * H, 23 * H, 2 * H, 20 * H, 1 * H]

    assert elapsed_times(clock, 18 * H, starts_at_line=True) == [0, 5 * H, 8 * H, 26 * H, 31 * H]


def test_elapsed_times_keep_gaps_and_clamp_small_steps_back() -> None:
    clock = [6 * H, None, 8 * H, 8 * H - 60, None]

    assert elapsed_times(clock, 6 * H, starts_at_line=True) == [0, None, 2 * H, 2 * H, None]


def test_a_start_just_before_a_midnight_gun() -> None:
    # Crossed the line at 23:59:50 for a 00:00:03 gun: 13 s early, not a day late.
    clock = [23 * H + 59 * 60 + 50, 1 * H]

    gun = elapsed_times(clock, 3, starts_at_line=True)

    assert gun == [-13, H - 3]
    assert own_start_times(gun, starts_at_line=True) == ([0, H + 10], None)


def test_splits_are_from_the_runners_own_start() -> None:
    assert own_start_times([600, 4000, None, 9000], starts_at_line=True) == (
        [0, 3400, None, 8400],
        600,
    )
    # Without a timed start line, the gun is the only reference; negatives are dropped.
    assert own_start_times([-5, 4000], starts_at_line=False) == ([None, 4000], None)


def test_first_passage_after_midnight_without_a_start_passage() -> None:
    assert elapsed_times([None, 5 * H], 18 * H, starts_at_line=True) == [None, 11 * H]


def test_passages_map_to_control_points_by_id() -> None:
    points = [point("0", 0), point("21", 5), point("110", 10)]

    assert passage_columns(points, [row({"00": "", "21": "", "110": ""})]) == {
        "00": 0,
        "21": 1,
        "110": 2,
    }


def test_passages_map_in_order_without_ids_and_without_a_start_column() -> None:
    points = [point(None, 0), point(None, 5), point(None, 10)]

    assert passage_columns(points, [row({"a": "", "b": ""})]) == {"a": 1, "b": 2}


def test_too_many_columns_fail() -> None:
    points = [point(None, 0), point(None, 5)]

    with pytest.raises(ImportFailed):
        passage_columns(points, [row({"a": "", "b": "", "c": ""})])


def test_build_race_statuses_and_offsets() -> None:
    points = [point("0", 0), point("1", 5), point("2", 10)]
    rows = [
        row({"0": "07:00:00", "1": "08:00:00", "2": "09:30:00"}, bib="1", n="1", cat="SE H"),
        row({"0": "07:10:00", "1": "08:30:00", "2": "xx"}, bib="2", n="2", cat=""),
        row({}, bib="3", n="3"),
        row({}, bib="3", n="4"),
    ]

    race = build_race(points, rows, Start("2024-05-01", "07:00:00", None, None))

    first, second, third = race.runners
    assert (first.status, first.finish_seconds, first.position, first.sex) == (
        "finished",
        9000,
        1,
        "Male",
    )
    assert (first.elapsed, first.wave_offset_seconds) == ([0, 3600, 9000], None)
    # A later wave: splits from the runner's own start, the offset kept aside.
    assert (second.elapsed, second.wave_offset_seconds) == ([0, 4800, None], 600)
    assert (second.status, second.position) == ("dnf", None)
    assert third.elapsed == [None, None, None]
    assert race.passages == 5
    assert any("could not be read" in w for w in race.warnings)
    assert any("repeated bib" in w for w in race.warnings)


def test_without_a_start_time_the_first_start_passage_is_used() -> None:
    points = [point("0", 0), point("1", 5)]
    rows = [row({"0": "07:00:05", "1": "08:00:00"}), row({"0": "07:00:00"}, bib="2")]

    race = build_race(points, rows, None)

    assert race.runners[0].elapsed == [0, 3595]
    assert race.runners[0].finish_seconds == 3600
    assert race.start_at is None


def test_a_race_without_a_course_fails() -> None:
    with pytest.raises(ImportFailed, match="no course"):
        build_race([], [], None)
