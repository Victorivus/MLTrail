"""Ported from the legacy ``tests/test_ai_dem.py`` (domain half): synthetic tiles, no I/O."""

import numpy as np
import pytest

from mltrail.domain.dem import (
    VOID,
    Grid,
    dem_track,
    sample_elevations,
    square_grid,
    tile_name,
    tile_origin,
)
from mltrail.domain.exceptions import ValidationFailed
from mltrail.domain.gpx import build_profile, parse_gpx

N = 5  # synthetic tiles are 5x5 (real ones are 3601x3601)


def linear_grid() -> Grid:
    """Elevation linear in row/col, so bilinear sampling is exact."""
    rows, cols = np.mgrid[0:N, 0:N]
    grid: Grid = (1000 + 100 * rows + 10 * cols).astype(np.int16)
    return grid


class Tiles:
    """In-memory tile provider that records requests."""

    def __init__(self, tiles: dict[str, Grid]) -> None:
        self.tiles = tiles
        self.requested: list[str] = []

    def get_tile(self, name: str) -> Grid | None:
        self.requested.append(name)
        return self.tiles.get(name)


@pytest.mark.parametrize(
    ("lat", "lon", "name"),
    [
        (42.25, 1.86, "N42E001"),
        (-33.9, 151.2, "S34E151"),
        (-0.5, -0.5, "S01W001"),
        (0.0, 0.0, "N00E000"),
        (40.4, -3.7, "N40W004"),
    ],
)
def test_tile_name(lat: float, lon: float, name: str) -> None:
    assert tile_name(lat, lon) == name


def test_tile_origin() -> None:
    assert tile_origin("N42E001") == (42, 1)
    assert tile_origin("S34W151") == (-34, -151)


@pytest.mark.parametrize("name", ["../etc/passwd", "N42E001.hgt", "n42e001", "N95E001", "N42E200"])
def test_tile_origin_rejects_anything_else(name: str) -> None:
    with pytest.raises(ValidationFailed):
        tile_origin(name)


def test_square_grid() -> None:
    assert square_grid(np.zeros(9, dtype=np.int16)).shape == (3, 3)
    with pytest.raises(ValidationFailed):
        square_grid(np.zeros(10, dtype=np.int16))


def test_bilinear_is_exact_on_linear_terrain() -> None:
    tiles = Tiles({"N45E006": linear_grid()})
    # lat 45.5 -> row 2, lon 6.25 -> col 1; lat 45.875 -> row 0.5, lon 6.6 -> col 2.4
    eles = sample_elevations(
        [45.5, 45.875, 46.0 - 1e-12, 45.0], [6.25, 6.6, 6.0, 7.0 - 1e-12], tiles
    )
    assert eles[0] == pytest.approx(1000 + 200 + 10)
    assert eles[1] == pytest.approx(1000 + 50 + 24)
    # North-west and south-east corners (lat 46.0 itself belongs to the tile above).
    assert eles[2] == pytest.approx(1000, abs=1e-6)
    assert eles[3] == pytest.approx(1000 + 400 + 40, abs=1e-6)
    assert tiles.requested == ["N45E006"]  # one lookup per tile, not per point


def test_missing_tile_gives_none() -> None:
    assert sample_elevations([45.5], [6.5], Tiles({})) == [None]


def test_void_cells_give_none() -> None:
    grid = linear_grid()
    grid[0, 0] = VOID
    near_void, far = sample_elevations([45.9, 45.1], [6.1, 6.9], Tiles({"N45E006": grid}))
    assert near_void is None
    assert far is not None


def test_points_across_two_tiles() -> None:
    tiles = Tiles({"N45E006": linear_grid(), "N45E007": linear_grid() + 5000})
    a, b = sample_elevations([45.5, 45.5], [6.25, 7.25], tiles)
    assert a is not None and b is not None
    assert b - a == pytest.approx(5000)


def course() -> str:
    # ~2 km northwards in N45E006 with a flat but jittery GPX <ele>, and one waypoint.
    points = "".join(
        f'<trkpt lat="{45.1 + i * 0.0009}" lon="6.5">'
        f"<ele>{1000 + (2 if i % 2 else -2)}</ele></trkpt>"
        for i in range(21)
    )
    return (
        '<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">'
        '<wpt lat="45.109" lon="6.5"><name>CP1</name></wpt>'
        f"<trk><trkseg>{points}</trkseg></trk></gpx>"
    )


def test_track_is_resampled_and_re_elevated() -> None:
    track = parse_gpx(course())
    dem, coverage = dem_track(track, Tiles({"N45E006": linear_grid()}), step_km=0.05)

    assert coverage == 1.0
    assert dem.total_distance_km == pytest.approx(track.total_distance_km, abs=1e-3)
    assert dem.control_points == track.control_points
    assert dem.dist_cumul[1] == pytest.approx(0.05)
    assert dem.n_points > track.n_points

    # Northwards means decreasing row: steadily falling terrain without the GPX jitter.
    lat = np.asarray(dem.lats)
    expected = 1000 + 100 * (46 - lat) * (N - 1) + 10 * 0.5 * (N - 1)
    np.testing.assert_allclose(np.asarray(dem.eles, dtype=float), expected, atol=1e-6)
    prof = build_profile(dem, smoothing_m=0)
    assert prof.total_gain_m == 0
    assert prof.total_loss_m == pytest.approx(-(expected[0] - expected[-1]), abs=1e-6)


def test_coverage_reports_missing_terrain() -> None:
    dem, coverage = dem_track(parse_gpx(course()), Tiles({}))
    assert coverage == 0.0
    assert all(e is None for e in dem.eles)
