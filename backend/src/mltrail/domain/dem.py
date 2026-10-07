"""Ground elevation from a digital elevation model (DEM) for GPX courses.

GPX ``<ele>`` values are unreliable (barometric drift, GPS noise, planner jitter) and inflate
D+/D-. Re-sampling the course on a terrain model lands within ~2% of official D+ on the
reference courses where the GPX was 3-7% over.

Tiles are the AWS Terrain Tiles "skadi" set: 1x1 degree SRTM-style ``.hgt`` grids at
1 arc-second, named like ``N42E001``. This module only does the maths; tiles come from a
:class:`TileProvider` (``mltrail.terrain.tiles`` downloads and caches them).
"""

import dataclasses
import math
import re
from collections.abc import Sequence
from typing import Protocol

import numpy as np
import numpy.typing as npt

from mltrail.domain.exceptions import ValidationFailed
from mltrail.domain.gpx import GpxTrack, resample_track

VOID = -32768  # SRTM no-data value
RESAMPLE_STEP_KM = 0.025  # the course is sampled every 25 m
MIN_COVERAGE = 0.95  # below this, fall back to the GPX elevation

_TILE_NAME = re.compile(r"([NS])(\d{2})([EW])(\d{3})")

Grid = npt.NDArray[np.int16]


class TileProvider(Protocol):
    def get_tile(self, name: str) -> Grid | None:
        """The square tile grid (rows north to south), or ``None`` where no tile exists."""
        ...


def tile_name(lat: float, lon: float) -> str:
    """Name of the tile containing ``(lat, lon)``, e.g. ``N42E001``."""
    la, lo = math.floor(lat), math.floor(lon)
    return f"{'N' if la >= 0 else 'S'}{abs(la):02d}{'E' if lo >= 0 else 'W'}{abs(lo):03d}"


def tile_origin(name: str) -> tuple[int, int]:
    """South-west corner ``(lat, lon)`` of a tile. Rejects anything but a valid tile name,
    so names are safe to put in URLs and file paths."""
    match = _TILE_NAME.fullmatch(name)
    if match is None:
        raise ValidationFailed(f"Not a DEM tile name: {name!r}")
    ns, lat, ew, lon = match.groups()
    origin = (int(lat) * (1 if ns == "N" else -1), int(lon) * (1 if ew == "E" else -1))
    if not (-90 <= origin[0] < 90 and -180 <= origin[1] < 180):
        raise ValidationFailed(f"Not a DEM tile name: {name!r}")
    return origin


def square_grid(cells: npt.NDArray[np.int16]) -> Grid:
    """Reshape a flat ``.hgt`` array into its square grid."""
    n = round(math.sqrt(cells.size))
    if n < 2 or n * n != cells.size:
        raise ValidationFailed(f"DEM tile is not square ({cells.size} cells)")
    return cells.reshape(n, n)


def sample_elevations(
    lats: Sequence[float], lons: Sequence[float], tiles: TileProvider
) -> list[float | None]:
    """Bilinearly interpolated elevation (m) at each point; ``None`` on voids or without a tile."""
    lat_arr = np.asarray(lats, dtype=float)
    lon_arr = np.asarray(lons, dtype=float)
    out = np.full(lat_arr.shape, np.nan)
    names = np.array([tile_name(a, o) for a, o in zip(lat_arr, lon_arr, strict=True)])

    for name in np.unique(names):
        grid = tiles.get_tile(str(name))
        if grid is None:
            continue
        idx = np.nonzero(names == name)[0]
        lat0, lon0 = tile_origin(str(name))
        n = grid.shape[0]
        # Rows run north -> south, columns west -> east.
        row = (lat0 + 1 - lat_arr[idx]) * (n - 1)
        col = (lon_arr[idx] - lon0) * (n - 1)
        r0 = np.clip(np.floor(row).astype(int), 0, n - 2)
        c0 = np.clip(np.floor(col).astype(int), 0, n - 2)
        fr, fc = row - r0, col - c0
        corners = np.stack(
            [grid[r0, c0], grid[r0, c0 + 1], grid[r0 + 1, c0], grid[r0 + 1, c0 + 1]]
        ).astype(float)
        corners[corners == VOID] = np.nan  # any void corner -> NaN result
        out[idx] = (
            corners[0] * (1 - fr) * (1 - fc)
            + corners[1] * (1 - fr) * fc
            + corners[2] * fr * (1 - fc)
            + corners[3] * fr * fc
        )

    return [None if np.isnan(v) else float(v) for v in out]


def dem_track(
    track: GpxTrack, tiles: TileProvider, step_km: float = RESAMPLE_STEP_KM
) -> tuple[GpxTrack, float]:
    """``track`` resampled every ``step_km`` with DEM elevations, and the DEM coverage.

    Resampling densifies sparse planner tracks so the DEM sees the terrain between vertices;
    distances and control points are unchanged. Callers fall back to the GPX elevation when
    coverage is below :data:`MIN_COVERAGE`.
    """
    dense = resample_track(track, step_km)
    eles = sample_elevations(dense.lats, dense.lons, tiles)
    coverage = (sum(e is not None for e in eles) / len(eles)) if eles else 0.0
    return dataclasses.replace(dense, eles=eles), coverage
