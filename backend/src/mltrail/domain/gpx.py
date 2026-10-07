"""GPX parsing, resampling and elevation profiles for course time prediction.

Uploaded files are untrusted: size and point counts are capped, and XML goes through
``defusedxml`` with DTDs forbidden (GPX never needs them), which rules out entity expansion
("billion laughs") and external entities.

Descent is kept NEGATIVE throughout, like the training data, so prediction inputs stay on
the model's distribution.
"""

import math
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, NamedTuple

import defusedxml
import defusedxml.ElementTree as SafeET

from mltrail.domain.exceptions import ValidationFailed

if TYPE_CHECKING:
    from xml.etree.ElementTree import Element

MAX_GPX_BYTES = 10 * 1024 * 1024
MAX_TRACK_POINTS = 200_000
# Waypoints are snapped to the track one by one (O(waypoints x points)), so cap them too.
MAX_WAYPOINTS = 1_000

EARTH_RADIUS_M = 6371008.8  # mean Earth radius


class GpxError(ValidationFailed):
    """The upload is not a usable GPX course."""


class GpxTooLarge(GpxError):
    pass


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in kilometres."""
    rlat1, rlat2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat / 2) ** 2 + math.cos(rlat1) * math.cos(rlat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(a)) / 1000.0


@dataclass
class GpxTrack:
    """Track points with cumulative distance, plus waypoints snapped onto the track.

    ``eles`` entries are ``None`` where the point has no elevation. ``control_points`` are
    ``(distance_km, name)`` sorted by distance.
    """

    lats: list[float] = field(default_factory=list)
    lons: list[float] = field(default_factory=list)
    eles: list[float | None] = field(default_factory=list)
    dist_cumul: list[float] = field(default_factory=list)
    control_points: list[tuple[float, str]] = field(default_factory=list)

    @property
    def total_distance_km(self) -> float:
        return self.dist_cumul[-1] if self.dist_cumul else 0.0

    @property
    def has_elevation(self) -> bool:
        return any(e is not None for e in self.eles)

    @property
    def n_points(self) -> int:
        return len(self.lats)


class _Point(NamedTuple):
    lat: float
    lon: float
    ele: float | None
    name: str | None


def _local(tag: str) -> str:
    """Tag without its XML namespace: ``{ns}trkpt -> trkpt``."""
    return tag.rsplit("}", 1)[-1]


def _coordinate(value: str, limit: float) -> float:
    try:
        number = float(value)
    except ValueError:
        raise GpxError("The GPX file has an invalid coordinate.") from None
    if not -limit <= number <= limit:
        raise GpxError("The GPX file has an invalid coordinate.")
    return number


def _read_points(root: "Element", tag: str, limit: int) -> list[_Point]:
    points: list[_Point] = []
    for el in root.iter():
        if _local(el.tag) != tag:
            continue
        lat, lon = el.get("lat"), el.get("lon")
        if lat is None or lon is None:
            continue
        if len(points) == limit:
            raise GpxTooLarge(f"The GPX file has more than {limit:,} <{tag}> points.")
        ele: float | None = None
        name: str | None = None
        for child in el:
            local = _local(child.tag)
            if local == "ele" and child.text:
                try:
                    ele = float(child.text)
                except ValueError:
                    ele = None
                if ele is not None and not math.isfinite(ele):
                    ele = None
            elif local == "name" and child.text:
                name = child.text.strip()
        points.append(_Point(_coordinate(lat, 90.0), _coordinate(lon, 180.0), ele, name))
    return points


def parse_gpx(data: bytes | str) -> GpxTrack:
    """Parse an uploaded GPX document; track points, else route points, are the course."""
    raw = data.encode("utf-8") if isinstance(data, str) else data
    if len(raw) > MAX_GPX_BYTES:
        raise GpxTooLarge(f"The GPX file is larger than {MAX_GPX_BYTES // (1024 * 1024)} MB.")
    text = raw.decode("utf-8", errors="replace")
    try:
        root = SafeET.fromstring(text, forbid_dtd=True)
    except defusedxml.DefusedXmlException:
        raise GpxError(
            "GPX file contains a DTD or entity declarations, which are not allowed."
        ) from None
    except SafeET.ParseError as exc:
        raise GpxError(f"Could not parse GPX file: {exc}") from None

    points = _read_points(root, "trkpt", MAX_TRACK_POINTS) or _read_points(
        root, "rtept", MAX_TRACK_POINTS
    )
    if not points:
        raise GpxError("No track points (<trkpt>) or route points (<rtept>) found in the GPX file.")

    track = GpxTrack()
    cumul = 0.0
    prev: _Point | None = None
    for point in points:
        if prev is not None:
            cumul += haversine_km(prev.lat, prev.lon, point.lat, point.lon)
        track.lats.append(point.lat)
        track.lons.append(point.lon)
        track.eles.append(point.ele)
        track.dist_cumul.append(round(cumul, 4))
        prev = point

    control = [
        (round(_nearest_track_distance(track, wpt.lat, wpt.lon), 3), wpt.name or "")
        for wpt in _read_points(root, "wpt", MAX_WAYPOINTS)
    ]
    control.sort(key=lambda c: c[0])
    track.control_points = control
    return track


def _nearest_track_distance(track: GpxTrack, lat: float, lon: float) -> float:
    """Cumulative distance of the track point closest to ``(lat, lon)``."""
    best_i, best_d = 0, math.inf
    for i, (plat, plon) in enumerate(zip(track.lats, track.lons, strict=True)):
        d = haversine_km(lat, lon, plat, plon)
        if d < best_d:
            best_d, best_i = d, i
    return track.dist_cumul[best_i]


def resample_track(track: GpxTrack, step_km: float) -> GpxTrack:
    """Points every ``step_km`` along the track, plus the exact finish.

    Positions and elevation are interpolated along each original leg, so the total distance
    is preserved; a missing elevation is carried from whichever neighbour has one. Control
    points are kept as they are.
    """
    if step_km <= 0:
        raise ValidationFailed("step_km must be positive")
    out = GpxTrack(control_points=list(track.control_points))
    d = track.dist_cumul
    if not d:
        return out

    targets = [k * step_km for k in range(int(d[-1] / step_km) + 1)]
    if d[-1] - targets[-1] > 1e-9:
        targets.append(d[-1])

    i = 0
    for target in targets:
        while i + 1 < len(d) - 1 and d[i + 1] < target:
            i += 1
        j = min(i + 1, len(d) - 1)
        span = d[j] - d[i]
        f = 0.0 if span <= 0 else min(1.0, max(0.0, (target - d[i]) / span))
        e0, e1 = track.eles[i], track.eles[j]
        if e0 is not None and e1 is not None:
            ele: float | None = e0 + f * (e1 - e0)
        else:
            ele = e0 if e0 is not None else e1
        out.lats.append(track.lats[i] + f * (track.lats[j] - track.lats[i]))
        out.lons.append(track.lons[i] + f * (track.lons[j] - track.lons[i]))
        out.eles.append(ele)
        out.dist_cumul.append(round(target, 4))
    return out


@dataclass
class Profile:
    """Cumulative distance (km), ascent (m, >= 0) and descent (m, <= 0) along the course."""

    dist: list[float]
    pos_cumul: list[float]
    neg_cumul: list[float]

    @property
    def total_distance_km(self) -> float:
        return self.dist[-1] if self.dist else 0.0

    @property
    def total_gain_m(self) -> float:
        return self.pos_cumul[-1] if self.pos_cumul else 0.0

    @property
    def total_loss_m(self) -> float:
        return self.neg_cumul[-1] if self.neg_cumul else 0.0


def build_profile(track: GpxTrack, smoothing_m: float = 3.0) -> Profile:
    """Cumulative D+/D- with a hysteresis of ``smoothing_m`` metres.

    Raw elevation is noisy and counting every wiggle inflates D+; changes smaller than the
    threshold are not booked. Points without elevation reuse the last known value. With no
    elevation at all, gain and loss stay 0.
    """
    dist = list(track.dist_cumul)
    pos_cumul = [0.0]
    neg_cumul = [0.0]

    ref = next((e for e in track.eles if e is not None), None)
    last = ref
    gain = 0.0
    loss = 0.0

    for i in range(1, len(dist)):
        ele = track.eles[i]
        if ele is None:
            ele = last
        if ele is None or ref is None:
            pos_cumul.append(gain)
            neg_cumul.append(loss)
            if ele is not None:
                ref = last = ele
            continue
        diff = ele - ref
        if diff > smoothing_m:
            gain += diff
            ref = ele
        elif diff < -smoothing_m:
            loss += diff
            ref = ele
        last = ele
        pos_cumul.append(gain)
        neg_cumul.append(loss)

    return Profile(dist=dist, pos_cumul=pos_cumul, neg_cumul=neg_cumul)


def normalize_cuts(cuts: Sequence[float], total_km: float, tol_km: float = 0.2) -> list[float]:
    """Interior split distances, sorted, without points within ``tol_km`` of each other or
    of the start/finish."""
    cleaned: list[float] = []
    for c in sorted(float(x) for x in cuts):
        if c <= tol_km or c >= total_km - tol_km:
            continue
        if cleaned and c - cleaned[-1] < tol_km:
            continue
        cleaned.append(round(c, 3))
    return cleaned


def even_cuts(total_km: float, step_km: float) -> list[float]:
    """Interior split distances every ``step_km`` kilometres."""
    if step_km <= 0:
        return []
    cuts = []
    d = step_km
    while d < total_km - 1e-9:
        cuts.append(round(d, 3))
        d += step_km
    return normalize_cuts(cuts, total_km, tol_km=min(0.2, step_km / 4))
