"""A typed client for LiveTrail's archive (port of src/scraper/scraper.py).

Same endpoints and parsing as the legacy scraper, with these differences:

- Only https://livetrail.net is ever contacted. Event codes, years, race codes and bibs are
  checked against strict patterns before they are placed into a URL (SSRF, 07-security).
- XML is parsed with defusedxml; a page that isn't the expected XML reads as "not found".
- One shared :class:`RateLimiter` (1 request/s by default) replaces the random 1-3 s polite
  delay; the retry/backoff on 429, 5xx and connection errors is kept (2 s, 4 s, 8 s + jitter).
- The User-Agent names the app and a contact URL instead of a spoofed browser string.
- The HTTP client and the limiter are injected, so tests replay recorded responses.
"""

import html
import json
import random
import re
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from importlib import metadata
from typing import TypeVar
from xml.etree.ElementTree import Element, ParseError

import httpx
import structlog
from defusedxml import DefusedXmlException
from defusedxml.ElementTree import fromstring

from mltrail.core.settings import Settings
from mltrail.domain.exceptions import ValidationFailed

log = structlog.get_logger(__name__)

HOST = "livetrail.net"
BASE_URL = f"https://{HOST}"

# Codes seen in 12 years of LiveTrail data: events are lowercase words joined by hyphens
# (an underscore would be ambiguous in "/histo/{event}_{year}"), races may also use
# upper case and underscores ("25km_1", "100MILE"), bibs are digits (letters allowed).
EVENT_CODE_PATTERN = r"[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?"
RACE_CODE_PATTERN = r"[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38}[A-Za-z0-9])?"
_EVENT_CODE = re.compile(EVENT_CODE_PATTERN)
_RACE_CODE = re.compile(RACE_CODE_PATTERN)
_BIB = re.compile(r"[A-Za-z0-9]{1,12}")
MIN_YEAR, MAX_YEAR = 1990, 2100


def check_event_code(code: str) -> str:
    if not _EVENT_CODE.fullmatch(code):
        raise ValidationFailed(f"Not a LiveTrail event code: {code[:60]!r}")
    return code


def check_year(year: int) -> int:
    if not MIN_YEAR <= year <= MAX_YEAR:
        raise ValidationFailed(f"Not a plausible year: {year}")
    return year


def check_race_code(code: str) -> str:
    if not _RACE_CODE.fullmatch(code):
        raise ValidationFailed(f"Not a LiveTrail race code: {code[:60]!r}")
    return code


def check_bib(bib: str) -> str:
    if not _BIB.fullmatch(bib):
        raise ValidationFailed(f"Not a bib number: {bib[:60]!r}")
    return bib


def user_agent(contact_url: str, version: str) -> str:
    """An honest User-Agent: who we are and where to reach us."""
    return f"MLTrail/{version} (+{contact_url}; trail-running results archive)"


class LiveTrailError(Exception):
    """LiveTrail couldn't be reached or answered with something unusable. User-safe text."""


class RateLimiter:
    """Spaces requests at least ``1 / per_second`` apart, across every thread sharing it."""

    def __init__(
        self,
        per_second: float,
        *,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        if per_second <= 0:
            raise ValueError("per_second must be positive")
        self.interval = 1.0 / per_second
        self._clock = clock
        self._sleep = sleep
        self._next = float("-inf")
        self._lock = threading.Lock()

    def wait(self) -> None:
        # Sleeping while holding the lock is the point: callers queue up behind each other.
        with self._lock:
            now = self._clock()
            if self._next > now:
                self._sleep(self._next - now)
                now = self._next
            self._next = now + self.interval


def _only_livetrail(request: httpx.Request) -> None:
    # Also runs for redirects, so a redirect can't take us to another host.
    if request.url.scheme != "https" or request.url.host != HOST:
        raise LiveTrailError(f"Refusing to contact {request.url.host!r}.")


def make_http_client(
    *, user_agent: str, timeout_seconds: float, transport: httpx.BaseTransport | None = None
) -> httpx.Client:
    return httpx.Client(
        base_url=BASE_URL,
        headers={
            "User-Agent": user_agent,
            "Accept": "application/xml,text/xml,application/json;q=0.9,*/*;q=0.5",
        },
        timeout=httpx.Timeout(timeout_seconds),
        follow_redirects=True,
        max_redirects=3,
        event_hooks={"request": [_only_livetrail]},
        transport=transport,
    )


# --- What LiveTrail returns ----------------------------------------------------------------


@dataclass(frozen=True)
class CoursePoint:
    """A control point of a race's course; gain and loss are cumulative from the start."""

    idpt: str | None
    code: str
    name: str | None
    distance_km: float
    gain_m: int
    loss_m: int


@dataclass(frozen=True)
class ResultRow:
    """One line of the results table; ``passages`` maps control point ids to clock times."""

    position: str
    bib: str
    surname: str
    name: str
    category: str
    passages: dict[str, str]


@dataclass(frozen=True)
class Identity:
    """coureur.php's identity card: ``sex`` is H/F, ``age_group`` LiveTrail's ``descat``."""

    sex: str
    age_group: str
    category: str


@dataclass(frozen=True)
class Start:
    """The official start of a race, local wall-clock (``weekday`` 1 = Monday)."""

    date: str | None
    time: str | None
    tz: str | None
    weekday: str | None


@dataclass(frozen=True)
class Runner:
    identity: Identity | None
    start: Start | None


@dataclass(frozen=True)
class RaceSchedule:
    """A race on an edition's home page, published before the race is run.

    ``planned_start`` is local wall-clock time stored as UTC (like ``Race.start_at``).
    ``launched`` and ``has_finishers`` are None when LiveTrail doesn't say.
    """

    planned_start: datetime | None
    launched: bool | None
    has_finishers: bool | None


# --- Parsing (pure, tested on recorded pages) ------------------------------------------------


def _xml(content: bytes) -> Element | None:
    """The document's root, or None when it isn't XML (LiveTrail's HTML "not found" page)."""
    try:
        return fromstring(content.strip())
    except (ParseError, DefusedXmlException):
        return None


def _iter(root: Element, tag: str) -> Iterator[Element]:
    # The legacy scraper read some pages with an HTML parser, which ignores case.
    return (e for e in root.iter() if isinstance(e.tag, str) and e.tag.lower() == tag)


def _find(root: Element, tag: str) -> Element | None:
    return next(_iter(root, tag), None)


def parse_event_list(content: bytes) -> dict[str, str]:
    """``{code: raw name}`` from homeFunctions.php ``dispAllEvents``."""
    data = json.loads(content)
    return {code: str(info["nom"]) for code, info in data["infoCourse"]["cal"].items()}


def parse_event_years(content: bytes) -> dict[str, list[int]]:
    """``{code: [year, ...]}`` from eventFunctions.php ``dispEventPass`` (archived editions)."""
    data = json.loads(content)
    years: dict[str, list[int]] = {}
    for code, info in data["calPass"].items():
        years[code] = sorted((int(y) for y in info["res"] if str(y).isdigit()), reverse=True)
    return years


def parse_races(content: bytes) -> dict[str, str] | None:
    """``{race code: name}`` from passages.php; None if the page has no ``<courses>``."""
    root = _xml(content)
    courses = _find(root, "courses") if root is not None else None
    if courses is None:
        return None
    return {c.attrib["id"]: c.attrib.get("n", c.attrib["id"]) for c in _iter(courses, "c")}


def parse_results(content: bytes) -> list[ResultRow] | None:
    """The results table from passages.php (POST), in LiveTrail's order."""
    root = _xml(content)
    if root is None:
        return None
    rows = []
    for line in _iter(root, "l"):
        passages = {p.attrib["idpt"]: p.attrib.get("h", "") for p in _iter(line, "p")}
        rows.append(
            ResultRow(
                position=line.attrib.get("n", ""),
                bib=line.attrib.get("doss", ""),
                surname=line.attrib.get("nom", ""),
                name=line.attrib.get("prenom", ""),
                category=line.attrib.get("cat", ""),
                passages=passages,
            )
        )
    return rows


def _unique_code(taken: dict[str, CoursePoint], code: str) -> str:
    """Legacy ``_clean_control_name``: "2-Name" for a repeated name, or bump a leading digit."""
    while code in taken:
        code = str(int(code[0]) + 1) + code[1:] if code[0].isdigit() else "2-" + code
    return code


def _number(value: str) -> float:
    return float(value.strip() or 0)


def parse_control_points(content: bytes) -> dict[str, list[CoursePoint]] | None:
    """Every race's course from parcours.php, in course order.

    LiveTrail gives cumulative D+ (``d``) and the altitude (``a``); the cumulative descent is
    D+ minus the altitude gained since the start.
    """
    root = _xml(content)
    if root is None:
        return None
    courses: dict[str, list[CoursePoint]] = {}
    for points in _iter(root, "points"):
        race = points.attrib.get("course")
        if not race:
            continue
        pts = list(_iter(points, "pt"))
        if not pts:
            continue
        start_altitude = _number(pts[0].attrib.get("a", "0"))
        by_code: dict[str, CoursePoint] = {}
        for pt in pts:
            gain = round(_number(pt.attrib.get("d", "0")))
            altitude = _number(pt.attrib.get("a", "0"))
            code = _unique_code(by_code, pt.attrib.get("nc") or pt.attrib.get("n") or "?")
            by_code[code] = CoursePoint(
                idpt=pt.attrib.get("idpt"),
                code=code,
                name=pt.attrib.get("n") or None,
                distance_km=_number(pt.attrib.get("km", "0")),
                gain_m=gain,
                loss_m=round(gain - (altitude - start_altitude)),
            )
        courses[race] = list(by_code.values())
    return courses


def parse_runner(content: bytes) -> Runner | None:
    """coureur.php: the runner's identity and the race's official start."""
    root = _xml(content)
    if root is None:
        return None
    card = _find(root, "identite")
    identity = (
        Identity(
            sex=card.attrib.get("sx", "") or "",
            age_group=card.attrib.get("descat", "") or "",
            category=card.attrib.get("cat", "") or "",
        )
        if card is not None
        else None
    )
    start = None
    passages = _find(root, "pass")
    if passages is not None:
        for e in _iter(passages, "e"):
            if e.attrib.get("idpt") == "0":
                start = Start(
                    date=e.attrib.get("date"),
                    time=e.attrib.get("hd"),
                    tz=e.attrib.get("tz"),
                    weekday=e.attrib.get("jd"),
                )
                break
    if identity is None and start is None:
        return None
    return Runner(identity=identity, start=start)


def _flag(value: str | None) -> bool | None:
    return {"1": True, "0": False}.get((value or "").strip())


def _wall_clock(value: str | None) -> datetime | None:
    """``"2026-10-03 05:30:00"`` as wall-clock time stored as UTC; None if unreadable."""
    try:
        return datetime.strptime((value or "").strip(), "%Y-%m-%d %H:%M:%S").replace(tzinfo=UTC)
    except ValueError:
        return None


def parse_schedule(content: bytes) -> dict[str, RaceSchedule] | None:
    """``{race code: schedule}`` from an edition's home page; None if it has no schedule.

    Each race is an ``<e id=...>`` holding ``<info dtdep=... launched=...>`` and
    ``<hasFinisher v=...>``. Old editions' home pages have none of this.
    """
    root = _xml(content)
    if root is None:
        return None
    schedule: dict[str, RaceSchedule] = {}
    for race in _iter(root, "e"):
        code = race.attrib.get("id")
        info = _find(race, "info")
        if not code or info is None:
            continue
        finishers = _find(race, "hasfinisher")
        schedule[code] = RaceSchedule(
            planned_start=_wall_clock(info.attrib.get("dtdep")),
            launched=_flag(info.attrib.get("launched")),
            has_finishers=_flag(finishers.attrib.get("v")) if finishers is not None else None,
        )
    return schedule or None


def clean_event_name(raw: str) -> str:
    """Drop the year, French ordinals and markup from a LiveTrail event name (legacy rules)."""
    name = " ".join(w for w in raw.split() if not (w.isdigit() and len(w) == 4)).strip()
    name = re.sub(r"^\d{4}|\d{4}$", "", name).strip()
    name = re.sub(r"(\d{1,2}(?:e|ème))", "", name).strip()
    name = re.sub(r"<[^<]+?>", "", name).strip()
    return " ".join(html.unescape(name).split())


# --- The client ------------------------------------------------------------------------------

T = TypeVar("T")


class LiveTrailClient:
    """Fetches and parses LiveTrail pages. Not tied to the database."""

    MAX_RETRIES = 3
    BACKOFF_BASE = 2.0
    MAX_BACKOFF = 60.0

    def __init__(
        self,
        http: httpx.Client,
        limiter: RateLimiter,
        *,
        sleep: Callable[[float], None] = time.sleep,
        jitter: Callable[[], float] = random.random,
    ) -> None:
        self._http = http
        self._limiter = limiter
        self._sleep = sleep
        self._jitter = jitter
        # Which of the two archive URL shapes an edition uses, once known.
        self._slugs: dict[tuple[str, int], str] = {}
        self.requests = 0

    def _backoff(self, attempt: int, response: httpx.Response | None = None) -> float:
        delay = self.BACKOFF_BASE * 2.0**attempt + self._jitter()
        retry_after: str = response.headers.get("Retry-After", "") if response is not None else ""
        if retry_after.isdigit():
            delay = max(delay, float(retry_after))
        return min(delay, self.MAX_BACKOFF)

    def _request(
        self, method: str, path: str, data: dict[str, str] | None = None
    ) -> httpx.Response:
        for attempt in range(self.MAX_RETRIES + 1):
            self._limiter.wait()
            self.requests += 1
            try:
                response = self._http.request(method, path, data=data)
            except httpx.TransportError as exc:
                if attempt == self.MAX_RETRIES:
                    log.warning("livetrail_unreachable", path=path, error=str(exc))
                    raise LiveTrailError("LiveTrail could not be reached.") from exc
                delay = self._backoff(attempt)
                log.info("livetrail_retry", path=path, error=type(exc).__name__, delay=delay)
                self._sleep(delay)
                continue
            if (response.status_code == 429 or response.status_code >= 500) and (
                attempt < self.MAX_RETRIES
            ):
                delay = self._backoff(attempt, response)
                log.info("livetrail_retry", path=path, status=response.status_code, delay=delay)
                self._sleep(delay)
                continue
            return response
        raise AssertionError("unreachable")  # pragma: no cover

    def _ok(self, method: str, path: str, data: dict[str, str] | None = None) -> bytes:
        response = self._request(method, path, data)
        if response.status_code != 200:
            raise LiveTrailError(f"LiveTrail answered {response.status_code} for {path}.")
        return response.content

    def _edition(
        self,
        event: str,
        year: int,
        page: str,
        parse: Callable[[bytes], T | None],
        *,
        method: str = "GET",
        data: dict[str, str] | None = None,
    ) -> T | None:
        """A page of an edition's archive. Old editions live at ``{event}{year}``, newer ones
        at ``{event}_{year}``; a missing one may still answer 200 with LiveTrail's home page."""
        key = (check_event_code(event), check_year(year))
        known = self._slugs.get(key)
        slugs = [known] if known else [f"{event}_{year}", f"{event}{year}"]
        for slug in slugs:
            response = self._request(method, f"/histo/{slug}/{page}", data)
            if response.status_code != 200:
                continue
            parsed = parse(response.content)
            if parsed is not None:
                self._slugs[key] = slug
                return parsed
        return None

    def list_events(self) -> dict[str, str]:
        """Every event LiveTrail knows: ``{code: cleaned name}``."""
        content = self._ok(
            "POST",
            "/phpFonctions/homeFunctions.php",
            {"mode": "dispAllEvents", "type": "livetrail.net"},
        )
        try:
            events = parse_event_list(content)
        except (ValueError, KeyError, TypeError) as exc:
            raise LiveTrailError("LiveTrail's event list could not be read.") from exc
        return {code: clean_event_name(name) or code for code, name in events.items()}

    def list_event_years(self) -> dict[str, list[int]]:
        """Archived editions per event. Lags behind the current season (see has_edition)."""
        content = self._ok(
            "POST",
            "/phpFonctions/eventFunctions.php",
            {"mode": "dispEventPass", "type": "livetrail.net"},
        )
        try:
            return parse_event_years(content)
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            raise LiveTrailError("LiveTrail's list of past editions could not be read.") from exc

    def list_races(self, event: str, year: int) -> dict[str, str] | None:
        """``{race code: name}`` of an edition; None if LiveTrail has no such edition."""
        return self._edition(event, year, "passages.php", parse_races)

    def has_edition(self, event: str, year: int) -> bool:
        """Whether an edition exists (legacy current-year probe), with a single request."""
        return self.list_races(event, year) is not None

    def control_points(self, event: str, year: int) -> dict[str, list[CoursePoint]] | None:
        return self._edition(event, year, "parcours.php", parse_control_points)

    def results(self, event: str, year: int, race: str) -> list[ResultRow] | None:
        form = {"course": check_race_code(race), "cat": "scratch", "from": "1", "to": "1000000"}
        return self._edition(event, year, "passages.php", parse_results, method="POST", data=form)

    def schedule(self, event: str, year: int) -> dict[str, RaceSchedule] | None:
        """The edition's home page: each race's planned start and whether it was run."""
        return self._edition(event, year, "", parse_schedule)

    def runner(self, event: str, year: int, bib: str) -> Runner | None:
        """coureur.php for one bib: identity card and the race's official start."""
        return self._edition(event, year, f"coureur.php?rech={check_bib(bib)}", parse_runner)

    def close(self) -> None:
        self._http.close()


def client_from_settings(settings: Settings, limiter: RateLimiter | None = None) -> LiveTrailClient:
    """The production client. Give every client of a process the same limiter."""
    http = make_http_client(
        user_agent=user_agent(str(settings.livetrail_contact_url), _version()),
        timeout_seconds=settings.livetrail_timeout_seconds,
    )
    return LiveTrailClient(http, limiter or RateLimiter(settings.livetrail_requests_per_second))


def _version() -> str:
    try:
        return metadata.version("mltrail")
    except metadata.PackageNotFoundError:  # pragma: no cover - running from a source tree
        return "dev"
