"""Synthetic GPX documents shared by the GPX, DEM and feature tests."""

from collections.abc import Iterable, Sequence

Point = tuple[float, float, float | None]


def gpx(
    points: Iterable[Point], waypoints: Sequence[tuple[float, float, str]] = (), tag: str = "trkpt"
) -> str:
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">',
    ]
    for lat, lon, name in waypoints:
        lines.append(f'<wpt lat="{lat}" lon="{lon}"><name>{name}</name></wpt>')
    if tag == "trkpt":
        lines.append("<trk><name>t</name><trkseg>")
        close = "</trkseg></trk>"
    else:
        lines.append("<rte>")
        close = "</rte>"
    for lat, lon, ele in points:
        if ele is None:
            lines.append(f'<{tag} lat="{lat}" lon="{lon}"></{tag}>')
        else:
            lines.append(f'<{tag} lat="{lat}" lon="{lon}"><ele>{ele}</ele></{tag}>')
    lines += [close, "</gpx>"]
    return "\n".join(lines)


def hill_track(n: int = 21) -> list[Point]:
    """~2 km northwards, +500 m then -400 m, with +/-1.5 m noise on alternate points."""
    points: list[Point] = []
    for i in range(n):
        ele: float = (1000 + i * 50) if i <= 10 else (1500 - (i - 10) * 40)
        ele += 1.5 if i % 2 == 0 else -1.5
        points.append((45.0 + i * 0.0009, 6.0, ele))
    return points
