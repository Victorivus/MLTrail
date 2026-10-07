"""Ported from the legacy ``tests/test_ai_gpx.py``, plus the upload limits."""

import pytest

from mltrail.domain import gpx as gpx_module
from mltrail.domain.exceptions import ValidationFailed
from mltrail.domain.gpx import (
    MAX_GPX_BYTES,
    GpxError,
    GpxTooLarge,
    build_profile,
    even_cuts,
    haversine_km,
    normalize_cuts,
    parse_gpx,
    resample_track,
)
from tests.domain.gpx_docs import gpx, hill_track


def test_one_degree_of_latitude() -> None:
    assert haversine_km(45.0, 6.0, 46.0, 6.0) == pytest.approx(111.19, abs=0.5)


def test_zero_distance() -> None:
    assert haversine_km(45.0, 6.0, 45.0, 6.0) == pytest.approx(0.0, abs=1e-6)


# --- parsing --------------------------------------------------------------------------


def test_basic_track() -> None:
    track = parse_gpx(gpx(hill_track()))
    assert track.n_points == 21
    assert track.has_elevation
    assert track.total_distance_km == pytest.approx(2.0, abs=0.1)
    assert len(track.dist_cumul) == 21
    assert track.dist_cumul[0] == 0.0


def test_bytes_input() -> None:
    assert parse_gpx(gpx(hill_track()).encode()).n_points == 21


def test_waypoints_become_control_points() -> None:
    track = parse_gpx(gpx(hill_track(), waypoints=[(45.0 + 10 * 0.0009, 6.0, "Summit")]))
    assert len(track.control_points) == 1
    dist, name = track.control_points[0]
    assert name == "Summit"
    assert dist == pytest.approx(1.0, abs=0.15)


def test_route_points_fallback() -> None:
    assert parse_gpx(gpx(hill_track(), tag="rtept")).n_points == 21


def test_missing_elevation() -> None:
    points = [(45.0 + i * 0.0009, 6.0, None) for i in range(5)]
    assert not parse_gpx(gpx(points)).has_elevation


BILLION_LAUGHS = (
    '<?xml version="1.0"?><!DOCTYPE gpx ['
    '<!ENTITY a "aaaaaaaaaa">'
    + "".join(
        f'<!ENTITY {b} "{("&" + a + ";") * 10}">'
        for a, b in zip("abcdefgh", "bcdefghi", strict=True)
    )
    + ']><gpx><trk><trkseg><trkpt lat="45" lon="6"><name>&i;</name>'
    "</trkpt></trkseg></trk></gpx>"
)


def test_billion_laughs_is_rejected() -> None:
    # 10^9 'a's if expanded: the parser must refuse the DTD before expanding anything.
    with pytest.raises(GpxError, match="DTD"):
        parse_gpx(BILLION_LAUGHS)


def test_external_entities_are_rejected() -> None:
    xxe = (
        '<?xml version="1.0"?><!DOCTYPE gpx [<!ENTITY x SYSTEM "file:///etc/passwd">]>'
        '<gpx><wpt lat="45" lon="6"><name>&x;</name></wpt></gpx>'
    )
    with pytest.raises(GpxError, match="DTD"):
        parse_gpx(xxe.encode())


def test_invalid_xml() -> None:
    with pytest.raises(GpxError):
        parse_gpx("not xml at all <<<")


def test_no_points() -> None:
    empty = '<?xml version="1.0"?><gpx xmlns="http://www.topografix.com/GPX/1/1"></gpx>'
    with pytest.raises(GpxError):
        parse_gpx(empty)


@pytest.mark.parametrize(("lat", "lon"), [("91", "6"), ("45", "-180.5"), ("nan", "6"), ("x", "6")])
def test_invalid_coordinates(lat: str, lon: str) -> None:
    with pytest.raises(GpxError, match="coordinate"):
        parse_gpx(f'<gpx><trk><trkseg><trkpt lat="{lat}" lon="{lon}"/></trkseg></trk></gpx>')


def test_errors_are_validation_failures() -> None:
    assert issubclass(GpxTooLarge, GpxError)
    assert issubclass(GpxError, ValidationFailed)


def test_oversize_input_is_rejected_before_parsing() -> None:
    # Not even XML: the size check must come first.
    with pytest.raises(GpxTooLarge, match="10 MB"):
        parse_gpx(b"<" * (MAX_GPX_BYTES + 1))


def test_input_at_the_size_limit_is_parsed() -> None:
    doc = gpx(hill_track()).encode()
    padded = doc + b" " * (MAX_GPX_BYTES - len(doc))
    assert parse_gpx(padded).n_points == 21


def test_point_cap(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(gpx_module, "MAX_TRACK_POINTS", 20)
    with pytest.raises(GpxTooLarge, match="20"):
        parse_gpx(gpx(hill_track(21)))
    assert parse_gpx(gpx(hill_track(20))).n_points == 20


def test_real_point_cap_is_200k() -> None:
    assert gpx_module.MAX_TRACK_POINTS == 200_000


def test_waypoint_cap(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(gpx_module, "MAX_WAYPOINTS", 2)
    wpts = [(45.0, 6.0, f"W{i}") for i in range(3)]
    with pytest.raises(GpxTooLarge):
        parse_gpx(gpx(hill_track(), waypoints=wpts))


# --- profile --------------------------------------------------------------------------


def test_smoothing_filters_noise() -> None:
    prof = build_profile(parse_gpx(gpx(hill_track())), smoothing_m=3.0)
    # +/-1.5 m noise is below the 3 m threshold.
    assert prof.total_gain_m == pytest.approx(500.0, abs=5.0)
    assert prof.total_loss_m == pytest.approx(-400.0, abs=5.0)


def test_descent_is_negative() -> None:
    prof = build_profile(parse_gpx(gpx(hill_track())))
    assert prof.total_loss_m < 0
    assert all(v <= 0 for v in prof.neg_cumul)
    assert all(v >= 0 for v in prof.pos_cumul)


def test_cumulative_monotonic() -> None:
    prof = build_profile(parse_gpx(gpx(hill_track())))
    assert prof.pos_cumul == sorted(prof.pos_cumul)
    assert prof.neg_cumul == sorted(prof.neg_cumul, reverse=True)


def test_no_elevation_zero_profile() -> None:
    points = [(45.0 + i * 0.0009, 6.0, None) for i in range(5)]
    prof = build_profile(parse_gpx(gpx(points)))
    assert prof.total_gain_m == 0.0
    assert prof.total_loss_m == 0.0


# --- cuts -----------------------------------------------------------------------------


def test_normalize_dedup_and_clamp() -> None:
    # 0.1 and 9.95 hug the ends; 5.0 and 5.05 collapse to one.
    assert normalize_cuts([0.1, 5.0, 5.05, 9.95], 10.0) == [5.0]


def test_normalize_sorts() -> None:
    assert normalize_cuts([7.0, 2.0, 4.0], 10.0) == [2.0, 4.0, 7.0]


def test_even_cuts_spacing() -> None:
    assert even_cuts(10.0, 3.0) == [3.0, 6.0, 9.0]


def test_even_cuts_non_positive_step() -> None:
    assert even_cuts(10.0, 0.0) == []


# --- resampling -----------------------------------------------------------------------


def test_spacing_and_total_distance_preserved() -> None:
    track = parse_gpx(gpx(hill_track()))
    dense = resample_track(track, 0.025)
    assert dense.total_distance_km == pytest.approx(track.total_distance_km, abs=1e-4)
    steps = [b - a for a, b in zip(dense.dist_cumul, dense.dist_cumul[1:], strict=False)]
    assert all(s == pytest.approx(0.025, abs=1e-4) for s in steps[:-1])
    assert steps[-1] <= 0.025 + 1e-9
    assert len(dense.lats) == len(dense.eles)


def test_positions_and_elevation_interpolated() -> None:
    track = parse_gpx(gpx([(45.0, 6.0, 1000.0), (45.009, 6.0, 1100.0)]))
    dense = resample_track(track, track.total_distance_km / 2)
    assert dense.n_points == 3
    assert dense.lats[1] == pytest.approx(45.0045, abs=1e-6)
    assert dense.eles[1] == pytest.approx(1050.0, abs=1e-6)
    assert dense.eles[-1] == pytest.approx(1100.0, abs=1e-6)


def test_missing_elevation_carried_from_neighbour() -> None:
    track = parse_gpx(gpx([(45.0, 6.0, None), (45.009, 6.0, 1100.0), (45.018, 6.0, None)]))
    assert all(e == 1100.0 for e in resample_track(track, 0.1).eles)


def test_keeps_control_points_and_profile_totals() -> None:
    climb: list[tuple[float, float, float | None]] = [
        (45.0 + i * 0.0009, 6.0, 1000.0 + i * 50) for i in range(11)
    ]
    track = parse_gpx(gpx(climb, waypoints=[(45.0045, 6.0, "CP1")]))
    dense = resample_track(track, 0.01)
    assert dense.control_points == track.control_points
    # Densifying straight legs must not invent (or lose) climb.
    assert build_profile(track, smoothing_m=0.0).total_gain_m == pytest.approx(500.0)
    b = build_profile(dense, smoothing_m=0.0)
    assert b.total_gain_m == pytest.approx(500.0)
    assert b.total_loss_m == pytest.approx(0.0)


def test_rejects_non_positive_step() -> None:
    with pytest.raises(ValidationFailed):
        resample_track(parse_gpx(gpx(hill_track())), 0)
