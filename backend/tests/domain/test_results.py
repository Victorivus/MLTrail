"""Ported from the legacy ``tests/test_results.py``.

Expected values come from running the legacy ``Results`` class on the same inputs and
converting its strings to seconds. (Several legacy assertions were vacuous, ``all(df == x)``
iterates column names, so some of their literals were stale; these are not.)
"""

import math

import numpy as np
import pandas as pd
import pytest

from mltrail.domain.exceptions import ValidationFailed
from mltrail.domain.results import (
    ControlPoint,
    RaceAnalysis,
    analyse_race,
    clamp_aberrant_paces,
    closest_finisher,
    distance_deltas,
    objective,
    pace_stats,
    parse_time_table,
    unwrap_midnight,
    window_mean,
)
from mltrail.domain.timefmt import parse_duration

Rows = dict[str, list[int | None]]


def rows(frame: pd.DataFrame) -> Rows:
    """Frame as ``{index: [values]}`` with whole seconds and ``None`` for NaN."""
    out: Rows = {}
    for label, values in zip(frame.index, frame.to_numpy(), strict=True):
        cells = [None if math.isnan(v) else int(v) for v in values]
        assert all(v is None or v == float(v) for v in values if not math.isnan(v))
        out[str(label)] = cells
    return out


def make_points(points: dict[str, tuple[float, int, int]]) -> dict[str, ControlPoint]:
    return {name: ControlPoint(*cp) for name, cp in points.items()}


def analyse(
    points: dict[str, tuple[float, int, int]],
    times: dict[str, list[str | float]],
    index: list[str],
    offset: str,
    *,
    waves: bool = False,
) -> RaceAnalysis:
    clock = parse_time_table(pd.DataFrame(times, index=index))
    return analyse_race(clock, make_points(points), parse_duration(offset), waves=waves)


# Transgrancanaria 2023: a missing passage for GREEN Tyler and a non-finisher (bib 500).
TGC_POINTS = {
    "Tenoya": (11.43, 348, -188),
    "Arucas": (19.44, 704, -482),
    "Teror": (31.95, 1509, -922),
    "Fontanales": (43.55, 2463, -1461),
    "El Hornillo": (53.51, 3089, -2339),
    "Artenara": (67.11, 4156, -2961),
    "Tejeda": (79.63, 4919, -3878),
    "Roque Nublo": (88.15, 5869, -4128),
    "Garañon": (91.32, 6042, -4372),
    "Tunte": (104.26, 6369, -5483),
    "Ayagaures": (116.57, 6803, -6500),
    "Meta Parque Sur": (130.74, 7000, -6970),
}
TGC_TIMES: dict[str, list[str | float]] = {
    "Tenoya": ["00:51:13", "00:50:46", "00:49:34", "00:49:34"],
    "Arucas": ["01:36:42", "01:35:19", "01:33:48", "01:33:48"],
    "Teror": ["02:52:18", "02:52:42", "02:49:13", "02:49:13"],
    "Fontanales": ["04:14:16", "04:14:19", "04:10:40", "04:10:40"],
    "El Hornillo": ["05:28:13", "05:28:31", "05:19:47", "05:19:47"],
    "Artenara": ["07:12:03", "07:09:21", "06:58:30", "06:58:30"],
    "Tejeda": ["08:34:43", "08:36:47", "08:27:01", np.nan],
    "Roque Nublo": ["09:50:27", np.nan, "09:51:18", np.nan],
    "Garañon": ["10:12:13", "10:20:43", "10:16:20", np.nan],
    "Tunte": ["11:26:32", "11:38:20", "11:35:38", np.nan],
    "Ayagaures": ["12:34:22", "12:52:21", "12:54:03", np.nan],
    "Meta Parque Sur": ["13:44:50", "14:06:59", "14:15:53", np.nan],
}

# Marathon du Mont-Blanc 2023: wave starts (women at 7:00, the rest at 7:30).
MDMB_POINTS = {
    "Place du t": (0.0, 0, 0),
    "Argenti": (9.68, 588, -364),
    "Col des po": (19.96, 1643, -673),
    "Vallo": (24.83, 1651, -1414),
    "Bois plagn": (33.02, 2215, -1790),
    "Flégère ra": (36.88, 2684, -1825),
    "Arrivée": (45.56, 2755, -2755),
}
MDMB_TIMES: dict[str, list[str | float]] = {
    "Place du t": ["07:30:01", "07:30:01", "07:00:01", "07:30:01", "07:30:01"],
    "Argenti": ["08:07:42", "08:07:43", "07:41:25", "08:07:57", "08:08:06"],
    "Col des po": ["09:04:17", "09:06:04", "08:47:39", "09:08:00", "09:08:37"],
    "Vallo": ["09:21:19", "09:23:13", "09:07:21", "09:26:24", "09:25:50"],
    "Bois plagn": ["10:05:02", "10:08:24", "09:57:12", "10:12:42", "10:11:21"],
    "Flégère ra": ["10:27:36", "10:33:59", "10:27:10", "10:39:21", "10:39:29"],
    "Arrivée": ["11:05:05", "11:10:51", "11:12:40", "11:16:45", "11:18:32"],
}

TGC_ELAPSED: dict[str, list[int]] = {
    "1": [3070, 5799, 10335, 15253, 19690, 25920, 30880, 35424, 36730, 41189, 45259, 49487],
    "2": [3043, 5716, 10359, 15256, 19708, 25758, 31004, 34122, 37240, 41897, 46338, 50816],
    "3": [2971, 5625, 10150, 15037, 19184, 25107, 30418, 35475, 36977, 41735, 46440, 51350],
}
TGC_PACES: dict[str, list[int]] = {
    "1": [268, 340, 362, 423, 445, 458, 396, 533, 411, 344, 330, 298],
    "2": [266, 333, 371, 422, 446, 444, 419, 365, 983, 359, 360, 316],
    "3": [259, 331, 361, 421, 416, 435, 424, 593, 473, 367, 382, 346],
}
TGC_PACES_NORM: dict[str, list[int]] = {
    "1": [205, 235, 220, 232, 273, 256, 246, 252, 266, 275, 244, 261],
    "2": [204, 231, 225, 231, 274, 249, 260, 173, 636, 287, 266, 277],
    "3": [199, 229, 220, 231, 255, 244, 263, 280, 306, 293, 282, 304],
}


@pytest.fixture
def tgc() -> RaceAnalysis:
    return analyse(TGC_POINTS, TGC_TIMES, ["1", "2", "3", "500"], "00:00:03")


@pytest.fixture
def mdmb() -> RaceAnalysis:
    index = ["0", "1", "2", "3", "4"]
    return analyse(MDMB_POINTS, MDMB_TIMES, index, "07:30:01", waves=True)


def test_non_finishers_are_dropped(tgc: RaceAnalysis) -> None:
    assert list(tgc.clock.index) == ["1", "2", "3"]


def test_clock_keeps_the_time_of_day(tgc: RaceAnalysis) -> None:
    # Raul BUTACI; the offset is only subtracted for elapsed times.
    assert rows(tgc.clock)["3"] == [t + 3 for t in TGC_ELAPSED["3"]]


def test_elapsed(tgc: RaceAnalysis) -> None:
    assert rows(tgc.elapsed) == TGC_ELAPSED
    assert rows(tgc.real) == TGC_ELAPSED  # no waves


def test_missing_passage_is_interpolated(tgc: RaceAnalysis) -> None:
    # GREEN Tyler missed Roque Nublo: midway between Tejeda and Garañon.
    assert rows(tgc.elapsed)["2"][7] == (31004 + 37240) // 2
    assert bool(tgc.interpolated.loc["2", "Roque Nublo"])
    assert int(tgc.interpolated.to_numpy().sum()) == 1


def test_time_deltas(tgc: RaceAnalysis) -> None:
    assert rows(tgc.time_deltas) == {
        "1": [3070, 2729, 4536, 4918, 4437, 6230, 4960, 4544, 1306, 4459, 4070, 4228],
        "2": [3043, 2673, 4643, 4897, 4452, 6050, 5246, 3118, 3118, 4657, 4441, 4478],
        "3": [2971, 2654, 4525, 4887, 4147, 5923, 5311, 5057, 1502, 4758, 4705, 4910],
    }


def test_paces(tgc: RaceAnalysis) -> None:
    assert rows(tgc.paces) == TGC_PACES


def test_paces_norm(tgc: RaceAnalysis) -> None:
    assert rows(tgc.paces_norm) == TGC_PACES_NORM


def test_distance_deltas() -> None:
    assert distance_deltas(make_points(TGC_POINTS)) == {
        "Tenoya": (11.43, 348, -188),
        "Arucas": (8.010000000000002, 356, -294),
        "Teror": (12.509999999999998, 805, -440),
        "Fontanales": (11.599999999999998, 954, -539),
        "El Hornillo": (9.96, 626, -878),
        "Artenara": (13.600000000000001, 1067, -622),
        "Tejeda": (12.519999999999996, 763, -917),
        "Roque Nublo": (8.52000000000001, 950, -250),
        "Garañon": (3.1699999999999875, 173, -244),
        "Tunte": (12.940000000000012, 327, -1111),
        "Ayagaures": (12.309999999999988, 434, -1017),
        "Meta Parque Sur": (14.170000000000016, 197, -470),
    }


def test_pace_stats(tgc: RaceAnalysis) -> None:
    means = [264, 334, 364, 422, 435, 445, 413, 497, 622, 356, 357, 320]
    assert rows(pace_stats(tgc.paces)) == {
        "mins": [259, 331, 361, 421, 416, 435, 396, 365, 411, 344, 330, 298],
        "first": [268, 340, 362, 423, 445, 458, 396, 533, 411, 344, 330, 298],
        "mean_4": means,
        "mean_20": means,
    }


def test_pace_stats_norm(tgc: RaceAnalysis) -> None:
    means = [202, 231, 221, 231, 267, 249, 256, 235, 402, 285, 264, 280]
    assert rows(pace_stats(tgc.paces_norm)) == {
        "mins": [199, 229, 220, 231, 255, 244, 246, 173, 266, 275, 244, 261],
        "first": [205, 235, 220, 232, 273, 256, 246, 252, 266, 275, 244, 261],
        "mean_4": means,
        "mean_20": means,
    }


def test_wave_start_elapsed_and_real_times(mdmb: RaceAnalysis) -> None:
    # Sophia LAUKLI started at 7:00, half an hour before the official start.
    elapsed = rows(mdmb.elapsed)
    assert elapsed["2"] == [-1800, 684, 4658, 5840, 8831, 10629, 13359]
    assert elapsed["0"] == [0, 2261, 5656, 6678, 9301, 10655, 12904]
    assert rows(mdmb.real)["2"] == [0, 2484, 6458, 7640, 10631, 12429, 15159]
    assert rows(mdmb.clock)["2"][0] == 7 * 3600 + 1


def test_start_line_has_no_leg_time_and_borrows_the_first_pace(mdmb: RaceAnalysis) -> None:
    assert rows(mdmb.time_deltas)["0"] == [None, 2261, 3395, 1022, 2623, 1354, 2249]
    assert rows(mdmb.paces) == {
        "0": [233, 233, 330, 209, 320, 350, 259],
        "1": [233, 233, 340, 211, 331, 397, 254],
        "2": [256, 256, 386, 242, 365, 465, 314],
        "3": [235, 235, 350, 226, 339, 414, 258],
        "4": [236, 236, 353, 212, 333, 437, 269],
    }
    assert rows(mdmb.paces_norm)["2"] == [159, 159, 190, 238, 216, 210, 290]


def test_wave_pace_stats(mdmb: RaceAnalysis) -> None:
    stats = rows(pace_stats(mdmb.paces))
    assert stats["mean_4"] == [239, 239, 351, 222, 338, 406, 271]
    assert stats["mean_20"] == [238, 238, 351, 220, 337, 412, 270]


@pytest.mark.parametrize(
    ("target", "position"),
    # 13:44:50, 14:06:59 and 14:15:53 finishes (offset 3 s).
    [("14:07:28", 1), ("14:05:21", 1), ("14:22:21", 2), ("0:00:00", 0)],
)
def test_closest_finisher(tgc: RaceAnalysis, target: str, position: int) -> None:
    assert closest_finisher(tgc.elapsed, parse_duration(target)) == position


def test_window_mean_matches_legacy(tgc: RaceAnalysis, mdmb: RaceAnalysis) -> None:
    assert list(window_mean(tgc.paces, 2, 5)) == [
        264, 334, 364, 422, 435, 445, 413, 497, 622, 356, 357, 320
    ]  # fmt: skip
    assert list(window_mean(tgc.paces, 1, 3)) == [
        267, 336, 366, 422, 445, 451, 407, 449, 697, 351, 345, 307
    ]  # fmt: skip
    assert list(window_mean(mdmb.paces, 3, 6)) == [238, 238, 351, 220, 337, 412, 270]
    assert list(window_mean(mdmb.paces, 2, 3)) == [244, 244, 363, 226, 348, 431, 284]
    assert list(window_mean(mdmb.paces, 4, 5)) == [242, 242, 363, 226, 345, 438, 280]


def test_window_mean_starts_at_the_first_runner(tgc: RaceAnalysis) -> None:
    # The legacy slice started at -2 and wrapped to the slowest runners (or crashed when
    # empty); the window now starts at the winner.
    assert list(window_mean(tgc.paces, 0, 5)) == list(window_mean(tgc.paces, 1, 3))


def test_window_mean_rejects_an_empty_window(tgc: RaceAnalysis) -> None:
    with pytest.raises(ValidationFailed):
        window_mean(tgc.paces, 1, 1)


def test_objective(tgc: RaceAnalysis) -> None:
    obj = objective(tgc, parse_duration("14:22:21"))

    assert obj.position == 2
    assert list(obj.elapsed) == TGC_ELAPSED["3"]
    assert list(obj.paces) == TGC_PACES["3"]
    assert list(obj.paces_norm) == TGC_PACES_NORM["3"]
    assert list(obj.mean_paces) == [264, 334, 364, 422, 435, 445, 413, 497, 622, 356, 357, 320]
    assert list(obj.mean_paces_norm) == [
        202, 231, 221, 231, 267, 249, 256, 235, 402, 285, 264, 280
    ]  # fmt: skip
    expected = [math.trunc(sum(col) / 3) for col in zip(*TGC_ELAPSED.values(), strict=True)]
    assert list(obj.mean_elapsed) == expected


def test_times_must_match_control_points() -> None:
    clock = parse_time_table(pd.DataFrame({"B": ["1:00:00"]}))
    with pytest.raises(ValidationFailed):
        analyse_race(clock, make_points({"A": (1.0, 0, 0)}), 0)


def test_parse_time_table() -> None:
    frame = pd.DataFrame({"A": ["7:30:01", "", None, np.nan, "nan", "1 day, 0:10:00"]})
    values = parse_time_table(frame)["A"].tolist()
    assert values[0] == 27001
    assert all(math.isnan(v) for v in values[1:5])
    assert values[5] == 87000


# --- clean_times regressions (legacy README cases) -------------------------------------

SIMPLE_POINTS = {
    "CP1": (5.0, 50, -20),
    "CP2": (10.0, 100, -40),
    "CP3": (15.0, 150, -60),
    "CP4": (20.0, 200, -80),
}


def test_dead_control_point_is_dropped() -> None:
    # mut 2023: a checkpoint never fired. It must not get invented times.
    points = {
        "CP1": (5.0, 50, -20),
        "DEAD": (10.0, 100, -40),
        "CP2": (15.0, 150, -60),
        "CP3": (20.0, 200, -80),
    }
    times: dict[str, list[str | float]] = {
        "CP1": ["01:00:00", "01:10:00"],
        "DEAD": [np.nan, np.nan],
        "CP2": ["02:00:00", "02:15:00"],
        "CP3": ["03:00:00", "03:30:00"],
    }
    race = analyse(points, times, ["1", "2"], "00:00:00")

    assert list(race.clock.columns) == ["CP1", "CP2", "CP3"]
    assert list(race.control_points) == ["CP1", "CP2", "CP3"]
    assert list(race.paces.columns) == ["CP1", "CP2", "CP3"]


def test_consecutive_gaps_are_spread_linearly() -> None:
    # penyagolosa 2022 mim: two missed checkpoints used to get the same midpoint.
    times: dict[str, list[str | float]] = {
        "CP1": ["01:00:00", "01:00:00"],
        "CP2": [np.nan, "02:00:00"],
        "CP3": [np.nan, "03:00:00"],
        "CP4": ["04:00:00", "04:00:00"],
    }
    race = analyse(SIMPLE_POINTS, times, ["1", "2"], "00:00:00")

    assert rows(race.clock)["1"] == [3600, 7200, 10800, 14400]
    assert rows(race.interpolated.astype(float)) == {"1": [0, 1, 1, 0], "2": [0, 0, 0, 0]}


def test_small_backward_step_is_clamped_not_wrapped() -> None:
    # trailnloue 2019 76km2j: an interpolated time just below the previous one used to add
    # 24 h to the rest of the row.
    points = {"CP0": (0.5, 0, 0), **SIMPLE_POINTS}
    times: dict[str, list[str | float]] = {
        "CP0": ["00:30:00", "00:30:00"],
        "CP1": ["01:00:00", "01:00:00"],
        "CP2": [np.nan, "01:20:00"],
        "CP3": ["00:45:00", "01:30:00"],
        "CP4": ["03:00:00", "03:00:00"],
    }
    race = analyse(points, times, ["1", "2"], "00:00:00")

    assert rows(race.clock)["1"] == [1800, 3600, 3600, 3600, 10800]


def test_midnight_crossings_are_unwrapped() -> None:
    points = {
        "A": (10.0, 100, -100),
        "B": (20.0, 200, -200),
        "C": (30.0, 300, -300),
        "D": (40.0, 400, -400),
        "E": (50.0, 500, -500),
    }
    times: dict[str, list[str | float]] = {
        "A": ["22:00:00", "22:10:00"],
        "B": ["23:30:00", "23:40:00"],
        "C": ["01:00:00", np.nan],
        "D": ["23:00:00", "23:20:00"],
        "E": ["00:30:00", "00:50:00"],
    }
    race = analyse(points, times, ["1", "2"], "20:00:00")

    # Same output as the legacy class on this input.
    assert rows(race.clock) == {
        "1": [79200, 84600, 90000, 169200, 174600],
        "2": [79800, 85200, 85200, 85200, 89400],
    }
    assert rows(race.paces) == {
        "1": [720, 540, 540, 7920, 540],
        "2": [780, 540, 540, 540, 420],
    }


def test_unwrap_midnight() -> None:
    assert unwrap_midnight([82800.0, 600.0, 300.0, 7200.0]) == [82800, 87000, 87000, 93600]


def test_clamp_absolute_floor() -> None:
    # Below 2:00/km is always an artefact.
    paces = pd.DataFrame(
        {"CP1": [330, 30, 495], "CP2": [105, 360, 450], "CP3": [300, 345, 480]},
        index=["a", "b", "c"],
        dtype=float,
    )
    assert rows(clamp_aberrant_paces(paces)) == {
        "a": [330, None, 300],
        "b": [None, 360, 345],
        "c": [495, 450, 480],
    }


def test_clamp_runner_consistency() -> None:
    # penyagolosa 2025 mim bib 234: fast for the runner, not for an elite.
    paces = pd.DataFrame(
        {
            "CP1": [600, 210, 630],
            "CP2": [150, 230, 600],  # 'a': 2:30/km against a ~10:00/km median
            "CP3": [615, 220, 660],
            "CP4": [585, 165, 630],  # 'b': 2:45/km is consistent with an elite median
        },
        index=["a", "b", "c"],
        dtype=float,
    )
    clamped = rows(clamp_aberrant_paces(paces))
    assert clamped["a"] == [600, None, 615, 585]
    assert clamped["b"] == [210, 230, 220, 165]
    assert clamped["c"] == [630, 600, 660, 630]
