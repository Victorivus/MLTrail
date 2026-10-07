"""A recorded LiveTrail: canned pages served through httpx.MockTransport (no network)."""

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

import httpx

from mltrail.ingestion.livetrail import LiveTrailClient, RateLimiter, make_http_client

FIXTURES = Path(__file__).parent / "fixtures"

HOME_PAGE = b"<!DOCTYPE html><html><body>LiveTrail<br></body></html>"

EVENTS = {
    "infoCourse": {
        "cal": {
            "transgrancanaria": {"nom": "Transgrancanaria 2023"},
            "saintelyon": {"nom": "68e SaintéLyon"},
            "newtrail": {"nom": "<b>New &amp; Trail</b> 2026"},
        }
    }
}
EVENT_YEARS: dict[str, Any] = {
    "calPass": {
        "transgrancanaria": {"res": {"2023": {}, "2022": {}}},
        "saintelyon": {"res": {"2021": {}}},
    }
}


def fixture(name: str) -> bytes:
    return (FIXTURES / name).read_bytes()


Handler = Callable[[httpx.Request], httpx.Response]


@dataclass
class FakeLiveTrail:
    """Serves ``pages[(method, path)]``; a callable value can vary the answer per request."""

    pages: dict[tuple[str, str], bytes | Handler] = field(default_factory=dict)
    requests: list[httpx.Request] = field(default_factory=list)

    def add_edition(self, slug: str, *, races: bytes, parcours: bytes) -> None:
        self.pages[("GET", f"/histo/{slug}/passages.php")] = races
        self.pages[("GET", f"/histo/{slug}/parcours.php")] = parcours

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if request.url.query:
            path += "?" + request.url.query.decode()
        if request.method == "POST" and path.endswith("/passages.php"):
            course = parse_qs(request.content.decode())["course"][0]
            page = self.pages.get(("POST", f"{path}#{course}"))
        else:
            page = self.pages.get((request.method, path))
        if page is None:
            # LiveTrail answers unknown archive pages with its home page, status 200.
            return httpx.Response(200, content=HOME_PAGE)
        if callable(page):
            return page(request)
        return httpx.Response(200, content=page)

    def paths(self) -> list[str]:
        return [
            r.url.path + (f"?{r.url.query.decode()}" if r.url.query else "") for r in self.requests
        ]


def standard_site() -> FakeLiveTrail:
    """transgrancanaria 2023 (new URL shape) with the 'classic' race and its results."""
    site = FakeLiveTrail()
    site.pages[("POST", "/phpFonctions/homeFunctions.php")] = json.dumps(EVENTS).encode()
    site.pages[("POST", "/phpFonctions/eventFunctions.php")] = json.dumps(EVENT_YEARS).encode()
    site.add_edition(
        "transgrancanaria_2023", races=fixture("races.xml"), parcours=fixture("parcours.xml")
    )
    site.pages[("POST", "/histo/transgrancanaria_2023/passages.php#classic")] = fixture(
        "results_classic.xml"
    )
    site.pages[("GET", "/histo/transgrancanaria_2023/coureur.php?rech=5")] = fixture("coureur.xml")
    return site


def make_client(site: FakeLiveTrail, sleeps: list[float] | None = None) -> LiveTrailClient:
    recorded = sleeps if sleeps is not None else []
    http = make_http_client(
        user_agent="MLTrail/test (+https://example.org/contact)",
        timeout_seconds=5,
        transport=httpx.MockTransport(site.handle),
    )
    # A limiter that never really sleeps keeps the tests instant.
    limiter = RateLimiter(1000.0, sleep=lambda _: None)
    return LiveTrailClient(http, limiter, sleep=recorded.append, jitter=lambda: 0.5)
