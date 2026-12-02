"""DEM tiles from the AWS Terrain Tiles bucket, cached on disk (``TileProvider`` adapter).

Each tile is ~16 MB to download and ~26 MB on disk, so a region is only fetched once. The
host is fixed and tile names are validated before they reach a URL or a path (spec 07).
"""

import gzip
import logging
import os
import tempfile
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path
from typing import BinaryIO

import numpy as np

from mltrail.domain.dem import Grid, square_grid, tile_origin

logger = logging.getLogger(__name__)

TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/skadi/{folder}/{name}.hgt.gz"
# A 1 arc-second tile is 3601 x 3601 int16; anything bigger is not a tile (or a gzip bomb).
MAX_TILE_BYTES = 3601 * 3601 * 2
_CHUNK = 1024 * 1024

Fetch = Callable[[str], BinaryIO | None]


def tile_url(name: str) -> str:
    tile_origin(name)  # validates the name
    return TILE_URL.format(folder=name[:3], name=name)


def fetch_tile(url: str) -> BinaryIO | None:
    """Open ``url``; ``None`` when the bucket has no such tile (open ocean)."""
    if not url.startswith("https://s3.amazonaws.com/elevation-tiles-prod/"):
        raise ValueError(f"Refusing to fetch {url!r}")
    try:
        response: BinaryIO = urllib.request.urlopen(url, timeout=60)  # noqa: S310 (fixed https host)
    except urllib.error.HTTPError as exc:
        # The bucket answers 403/404 for tiles that don't exist.
        if exc.code in (403, 404):
            return None
        raise
    return response


class TileCache:
    """Loads tiles from ``cache_dir``, downloading missing ones on first use.

    ``fetch`` is injectable so tests never touch the network.
    """

    def __init__(self, cache_dir: Path, fetch: Fetch = fetch_tile) -> None:
        self.cache_dir = cache_dir
        self.fetch = fetch
        self._tiles: dict[str, Grid | None] = {}

    def get_tile(self, name: str) -> Grid | None:
        if name not in self._tiles:
            self._tiles[name] = self._load(name)
        return self._tiles[name]

    def is_cached(self, name: str) -> bool:
        """Whether get_tile(name) can answer without the network."""
        tile_origin(name)  # validates the name before it reaches a path
        return (self.cache_dir / f"{name}.hgt").exists() or self._missing_marker(name).exists()

    def _missing_marker(self, name: str) -> Path:
        # Remembers tiles the bucket doesn't have (open ocean), so they aren't retried.
        return self.cache_dir / f"{name}.missing"

    def _load(self, name: str) -> Grid | None:
        url = tile_url(name)
        path = self.cache_dir / f"{name}.hgt"
        if not path.exists():
            if self._missing_marker(name).exists():
                return None
            if not self._download(url, path):
                self.cache_dir.mkdir(parents=True, exist_ok=True)
                self._missing_marker(name).touch()
                return None
        return square_grid(np.memmap(path, dtype=">i2", mode="r"))

    def _download(self, url: str, path: Path) -> bool:
        logger.info("Downloading DEM tile %s", url)
        response = self.fetch(url)
        if response is None:
            logger.info("No DEM tile at %s", url)
            return False
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        # Decompress to a temp file and rename, so a crash or a concurrent download never
        # leaves a truncated tile behind.
        fd, tmp = tempfile.mkstemp(dir=self.cache_dir, suffix=".part")
        try:
            with response, os.fdopen(fd, "wb") as out, gzip.GzipFile(fileobj=response) as gz:
                _copy_capped(gz, out, MAX_TILE_BYTES)
            os.chmod(tmp, 0o644)  # mkstemp creates 0600
            os.replace(tmp, path)
        except BaseException:
            os.unlink(tmp)
            raise
        return True


def _copy_capped(src: BinaryIO | gzip.GzipFile, dst: BinaryIO, limit: int) -> None:
    written = 0
    while chunk := src.read(_CHUNK):
        written += len(chunk)
        if written > limit:
            raise ValueError("DEM tile is larger than a 1 arc-second tile")
        dst.write(chunk)
