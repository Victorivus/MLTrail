"""Feature schema and builders. GPX segment tests are ported from the legacy
``tests/test_ai_gpx.py``; the race builders mirror ``src/database/load_features.py``."""

import dataclasses

import pytest

from mltrail.domain.features import (
    FEATURE_COLUMNS,
    FEATURE_SCHEMA_VERSION,
    CourseSegment,
    SegmentFeatures,
    TrainingRow,
    course_segments,
    feature_frame,
    profile_segments,
    training_rows,
    use_for_training,
    whole_course,
)
from mltrail.domain.gpx import Profile, build_profile, parse_gpx
from mltrail.domain.results import ControlPoint
from tests.domain.gpx_docs import gpx, hill_track


def test_schema() -> None:
    # Changing any of this invalidates every stored model: bump FEATURE_SCHEMA_VERSION.
    assert FEATURE_SCHEMA_VERSION == 1
    assert FEATURE_COLUMNS == (
        "dist_total",
        "elevation_pos_total",
        "elevation_neg_total",
        "dist_segment",
        "dist_cumul",
        "elevation_pos_segment",
        "elevation_pos_cumul",
        "elevation_neg_segment",
        "elevation_neg_cumul",
    )
    assert tuple(f.name for f in dataclasses.fields(SegmentFeatures)) == FEATURE_COLUMNS


def test_feature_frame_has_the_model_columns_in_order() -> None:
    row = SegmentFeatures(10.0, 500, -400, 2.5, 5.0, 100, 250, -50, -200)
    frame = feature_frame([row, row])
    assert tuple(frame.columns) == FEATURE_COLUMNS
    assert frame.iloc[0].tolist() == [10.0, 500, -400, 2.5, 5.0, 100, 250, -50, -200]


# --- race control points --------------------------------------------------------------

START = ControlPoint(0.0, 0, 0)
POINTS = [
    ControlPoint(11.43, 348, -188),
    ControlPoint(19.44, 704, -482),
    ControlPoint(31.95, 1509, -922),
]


def test_course_segments() -> None:
    legs = course_segments(POINTS)

    assert [leg.values() for leg in legs] == [
        (31.95, 1509, -922, 11.43, 11.43, 348, 348, -188, -188),
        (31.95, 1509, -922, 19.44 - 11.43, 19.44, 356, 704, -294, -482),
        (31.95, 1509, -922, 31.95 - 19.44, 31.95, 805, 1509, -440, -922),
    ]


def test_start_line_is_not_a_leg() -> None:
    assert course_segments([START, *POINTS]) == course_segments(POINTS)


def test_whole_course() -> None:
    assert whole_course(POINTS).values() == (
        31.95,
        1509,
        -922,
        31.95,
        31.95,
        1509,
        1509,
        -922,
        -922,
    )


def test_training_rows_for_a_finisher() -> None:
    rows = training_rows(POINTS, [3070, 5799, 10335])

    assert [(r.seq, r.segment_seconds) for r in rows] == [
        (0, 10335),
        (1, 3070),
        (2, 2729),
        (3, 4536),
    ]
    assert rows[0].features == whole_course(POINTS)
    assert [r.features for r in rows[1:]] == course_segments(POINTS)
    assert all(isinstance(r, TrainingRow) for r in rows)


def test_training_legs_are_measured_from_the_runner_start() -> None:
    # Wave start: the runner crossed the line 30 min early.
    rows = training_rows([START, *POINTS], [-1800, 3070, 5799, 10335])
    assert [r.segment_seconds for r in rows] == [10335, 4870, 2729, 4536]


def test_missed_passage_merges_legs() -> None:
    rows = training_rows(POINTS, [3070, None, 10335])

    legs = rows[1:]
    assert [r.seq for r in legs] == [1, 2]
    assert legs[1].segment_seconds == 10335 - 3070
    assert legs[1].features.dist_segment == pytest.approx(31.95 - 11.43)
    assert legs[1].features.elevation_pos_segment == 1509 - 348


def test_non_finisher_has_no_whole_race_row() -> None:
    rows = training_rows(POINTS, [3070, 5799, None])
    assert [r.seq for r in rows] == [1, 2]


def test_training_rows_need_one_time_per_point() -> None:
    with pytest.raises(ValueError):
        training_rows(POINTS, [1, 2])


def test_use_for_training() -> None:
    assert use_for_training(course_segments(POINTS)[0])
    assert not use_for_training(whole_course(POINTS))
    long_leg = dataclasses.replace(course_segments(POINTS)[0], dist_segment=30.0)
    assert not use_for_training(long_leg)


# --- GPX profile ----------------------------------------------------------------------


@pytest.fixture
def profile() -> Profile:
    return build_profile(parse_gpx(gpx(hill_track())), smoothing_m=3.0)


def test_profile_segments_match_legacy(profile: Profile) -> None:
    # Output of the legacy ai.gpx.segment_features on the same course.
    assert profile_segments(profile, [0.5, 1.0, 1.5]) == [
        CourseSegment(0.0, 0.5, SegmentFeatures(2.0, 500, -400, 0.5, 0.5, 247, 247, 0, 0)),
        CourseSegment(0.5, 1.0, SegmentFeatures(2.0, 500, -400, 0.5, 1.0, 253, 500, 0, 0)),
        CourseSegment(1.0, 1.5, SegmentFeatures(2.0, 500, -400, 0.5, 1.5, 0, 500, -203, -203)),
        CourseSegment(1.5, 2.0, SegmentFeatures(2.0, 500, -400, 0.5, 2.0, 0, 500, -197, -400)),
    ]


def test_sign_conventions(profile: Profile) -> None:
    for segment in profile_segments(profile, [1.0]):
        f = segment.features
        assert f.elevation_neg_total <= 0
        assert f.elevation_neg_segment <= 0
        assert f.elevation_neg_cumul <= 0
        assert f.elevation_pos_segment >= 0


def test_partials_sum_to_totals(profile: Profile) -> None:
    rows = [s.features for s in profile_segments(profile, [0.5, 1.0, 1.5])]
    assert sum(r.dist_segment for r in rows) == pytest.approx(rows[0].dist_total, abs=0.05)
    assert sum(r.elevation_pos_segment for r in rows) == pytest.approx(
        rows[0].elevation_pos_total, abs=1
    )
    assert sum(r.elevation_neg_segment for r in rows) == pytest.approx(
        rows[0].elevation_neg_total, abs=1
    )


def test_last_cumul_equals_total(profile: Profile) -> None:
    last = profile_segments(profile, [0.7, 1.3])[-1].features
    assert last.dist_cumul == pytest.approx(last.dist_total, abs=0.05)
    assert last.elevation_pos_cumul == last.elevation_pos_total


def test_no_cuts_single_segment(profile: Profile) -> None:
    segments = profile_segments(profile, [])
    assert len(segments) == 1
    assert segments[0].features.dist_segment == segments[0].features.dist_total


def test_empty_profile_has_no_segments() -> None:
    assert profile_segments(Profile(dist=[0.0], pos_cumul=[0.0], neg_cumul=[0.0]), [1.0]) == []
