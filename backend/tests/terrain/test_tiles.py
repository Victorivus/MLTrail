"""Ported from the legacy ``tests/test_ai_dem.py`` (cache half): an injected fetch, no network."""

import gzip
import io
import urllib.error
from pathlib import Path
from typing import BinaryIO

import numpy as np
import pytest

from mltrail.domain.dem import sample_elevations
from mltrail.domain.exceptions import ValidationFailed
from mltrail.terrain.tiles import TILE_URL, TileCache, fetch_tile, tile_url

N = 5


def tile_bytes(grid: np.typing.NDArray[np.int64]) -> bytes:
    """gzip-compressed big-endian int16 tile, as the bucket serves it."""
    return gzip.compress(np.asarray(grid, dtype=">i2").tobytes())


def linear_grid() -> np.typing.NDArray[np.int64]:
    rows, cols = np.mgrid[0:N, 0:N]
    grid: np.typing.NDArray[np.int64] = 1000 + 100 * rows + 10 * cols
    return grid


class FakeFetch:
    """Serves tiles by name and records every URL requested."""

    def __init__(self, tiles: dict[str, np.typing.NDArray[np.int64]]) -> None:
        self.tiles = tiles
        self.urls: list[str] = []

    def __call__(self, url: str) -> BinaryIO | None:
        self.urls.append(url)
        for name, grid in self.tiles.items():
            if url == TILE_URL.format(folder=name[:3], name=name):
                return io.BytesIO(tile_bytes(grid))
        return None


def test_tile_url() -> None:
    assert tile_url("N42E001") == (
        "https://s3.amazonaws.com/elevation-tiles-prod/skadi/N42/N42E001.hgt.gz"
    )
    with pytest.raises(ValidationFailed):
        tile_url("../../N42E001")


def test_fetch_refuses_other_hosts() -> None:
    with pytest.raises(ValueError, match="Refusing"):
        fetch_tile("https://example.com/elevation-tiles-prod/x")


def test_tile_is_downloaded_once_and_reused_from_disk(tmp_path: Path) -> None:
    fetch = FakeFetch({"N45E006": linear_grid()})
    TileCache(tmp_path, fetch).get_tile("N45E006")
    assert len(fetch.urls) == 1
    assert (tmp_path / "N45E006.hgt").exists()

    # A fresh cache (new process) reads the file and never fetches.
    fetch2 = FakeFetch({})
    grid = TileCache(tmp_path, fetch2).get_tile("N45E006")
    assert fetch2.urls == []
    assert grid is not None
    assert int(grid[2, 1]) == 1210


def test_missing_tile_is_none_and_not_refetched(tmp_path: Path) -> None:
    fetch = FakeFetch({})
    cache = TileCache(tmp_path, fetch)
    assert cache.get_tile("N45E006") is None
    assert cache.get_tile("N45E006") is None
    assert len(fetch.urls) == 1


def test_cache_is_a_tile_provider(tmp_path: Path) -> None:
    cache = TileCache(tmp_path, FakeFetch({"N45E006": linear_grid()}))
    assert sample_elevations([45.5], [6.25], cache) == [pytest.approx(1210)]


def test_invalid_name_never_reaches_fetch_or_disk(tmp_path: Path) -> None:
    fetch = FakeFetch({})
    with pytest.raises(ValidationFailed):
        TileCache(tmp_path, fetch).get_tile("../N45E006")
    assert fetch.urls == []


def test_failed_download_raises_and_leaves_no_partial_file(tmp_path: Path) -> None:
    def broken(url: str) -> BinaryIO | None:
        raise urllib.error.URLError("offline")

    with pytest.raises(urllib.error.URLError):
        TileCache(tmp_path, broken).get_tile("N45E006")

    def truncated(url: str) -> BinaryIO | None:
        return io.BytesIO(tile_bytes(linear_grid())[:20])

    with pytest.raises(EOFError):
        TileCache(tmp_path, truncated).get_tile("N45E006")
    assert list(tmp_path.iterdir()) == []


def test_oversize_tile_is_rejected(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("mltrail.terrain.tiles.MAX_TILE_BYTES", N * N * 2 - 1)
    with pytest.raises(ValueError, match="larger"):
        TileCache(tmp_path, FakeFetch({"N45E006": linear_grid()})).get_tile("N45E006")
    assert list(tmp_path.iterdir()) == []
