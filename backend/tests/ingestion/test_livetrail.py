from datetime import UTC, datetime

import httpx
import pytest

from mltrail.domain.exceptions import ValidationFailed
from mltrail.ingestion.livetrail import (
    CoursePoint,
    Identity,
    LiveTrailClient,
    LiveTrailError,
    RaceSchedule,
    RateLimiter,
    Start,
    check_bib,
    check_event_code,
    check_race_code,
    check_year,
    clean_event_name,
    make_http_client,
    parse_control_points,
    parse_races,
    parse_results,
    parse_runner,
    parse_schedule,
    user_agent,
)
from tests.ingestion.fake_livetrail import (
    HOME_PAGE,
    FakeLiveTrail,
    fixture,
    make_client,
    standard_site,
)

# --- Parsing recorded pages --------------------------------------------------------------


def test_control_points_follow_the_legacy_rules() -> None:
    courses = parse_control_points(fixture("parcours.xml"))

    assert courses is not None
    assert courses["classic"] == [
        CoursePoint("0", "Salida Cla", "Las Palmas", 0.0, 0, 0),
        CoursePoint("21", "Tenoya", "Tenoya", 10.0, 500, 200),
        CoursePoint("23", "Teror", "Teror", 20.5, 900, 700),
        CoursePoint("110", "Meta Parqu", "Meta Parque Sur", 30.0, 1000, 1000),
    ]


def test_repeated_control_point_names_get_unique_codes() -> None:
    courses = parse_control_points(fixture("parcours.xml"))

    assert courses is not None
    # Legacy _clean_control_name: "2-" prefix, then bump the leading digit.
    assert [p.code for p in courses["loops"]] == ["Lake", "2-Lake", "3-Lake", "1hut", "2hut"]


def test_races_of_an_edition() -> None:
    assert parse_races(fixture("races.xml")) == {
        "classic": "Classic 30 KM",
        "loops": "Loops",
        "kids": "Course des partenaires",
    }


def test_results_table() -> None:
    rows = parse_results(fixture("results_classic.xml"))

    assert rows is not None
    assert [r.bib for r in rows] == ["5", "14", "17", "18", "20"]
    first = rows[0]
    assert (first.position, first.surname, first.name, first.category) == (
        "1",
        "SIMON AYMERICH",
        "Andreu",
        "MA30H",
    )
    assert first.passages == {
        "00": "06:00:13",
        "21": "08:00:00",
        "23": "10:30:00",
        "110": "12:00:00",
    }
    assert rows[2].surname == "GREEN & CO"
    assert rows[4].passages == {}


def test_runner_card_and_race_start() -> None:
    runner = parse_runner(fixture("coureur.xml"))

    assert runner is not None
    assert runner.identity == Identity(sex="H", age_group="30-39", category="MA30H")
    assert runner.start == Start(date="2024-02-24", time="06:00:00.000", tz="1", weekday="6")


def test_html_pages_read_as_not_found() -> None:
    assert parse_races(HOME_PAGE) is None
    assert parse_control_points(HOME_PAGE) is None
    assert parse_runner(HOME_PAGE) is None


def test_xml_bombs_are_refused() -> None:
    bomb = (
        b'<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaaaaaaaa">'
        b'<!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><d><courses><c id="&b;" /></courses></d>'
    )

    assert parse_races(bomb) is None


@pytest.mark.parametrize(
    ("raw", "clean"),
    [
        ("Transgrancanaria 2023", "Transgrancanaria"),
        ("68e SaintéLyon", "SaintéLyon"),
        ("2019Templiers", "Templiers"),
        ("<b>New &amp; Trail</b> 2026", "New & Trail"),
    ],
)
def test_event_names_are_cleaned(raw: str, clean: str) -> None:
    assert clean_event_name(raw) == clean


# --- Input validation (nothing unchecked reaches a URL) -----------------------------------


@pytest.mark.parametrize("code", ["utmb", "grandraid-reunion", "a", "x" * 50])
def test_valid_event_codes(code: str) -> None:
    assert check_event_code(code) == code


@pytest.mark.parametrize(
    "code", ["", "UTMB", "../etc", "utmb_2024", "utmb/x", "utmb?x=1", "-utmb", "x" * 51, "é"]
)
def test_invalid_event_codes(code: str) -> None:
    with pytest.raises(ValidationFailed):
        check_event_code(code)


@pytest.mark.parametrize("code", ["classic", "25km_1", "100MILE", "86_1j"])
def test_valid_race_codes(code: str) -> None:
    assert check_race_code(code) == code


@pytest.mark.parametrize("code", ["", "a b", "x&cat=1", "../x", "_x"])
def test_invalid_race_codes(code: str) -> None:
    with pytest.raises(ValidationFailed):
        check_race_code(code)


def test_bibs_and_years() -> None:
    assert check_bib("1234") == "1234"
    assert check_year(2024) == 2024
    for bib in ("", "12 3", "1&rech=2", "1" * 13):
        with pytest.raises(ValidationFailed):
            check_bib(bib)
    for year in (1989, 2101):
        with pytest.raises(ValidationFailed):
            check_year(year)


def test_invalid_codes_never_reach_the_network() -> None:
    site = FakeLiveTrail()
    client = make_client(site)

    with pytest.raises(ValidationFailed):
        client.results("utmb", 2024, "x&to=1")
    with pytest.raises(ValidationFailed):
        client.runner("utmb", 2024, "1/../..")

    assert site.requests == []


# --- The client ---------------------------------------------------------------------------


def test_requests_identify_the_app() -> None:
    site = standard_site()

    make_client(site).list_events()

    sent = site.requests[0].headers["User-Agent"]
    assert sent == "MLTrail/test (+https://example.org/contact)"
    assert "Mozilla" not in user_agent("https://example.org", "1.0")
    assert user_agent("https://example.org", "1.0").startswith("MLTrail/1.0 (+https://example.org")


def test_events_and_archived_years() -> None:
    client = make_client(standard_site())

    assert client.list_events() == {
        "transgrancanaria": "Transgrancanaria",
        "saintelyon": "SaintéLyon",
        "newtrail": "New & Trail",
    }
    assert client.list_event_years() == {"transgrancanaria": [2023, 2022], "saintelyon": [2021]}


def test_old_editions_fall_back_to_the_second_url_shape_once() -> None:
    site = FakeLiveTrail()
    site.add_edition("saintelyon2021", races=fixture("races.xml"), parcours=fixture("parcours.xml"))
    client = make_client(site)

    assert client.list_races("saintelyon", 2021) is not None
    assert client.control_points("saintelyon", 2021) is not None

    # The first shape answers LiveTrail's home page; once the right one is known it is reused.
    assert site.paths() == [
        "/histo/saintelyon_2021/passages.php",
        "/histo/saintelyon2021/passages.php",
        "/histo/saintelyon2021/parcours.php",
    ]


def test_missing_editions_are_none() -> None:
    client = make_client(FakeLiveTrail())

    assert client.list_races("nothere", 2024) is None
    assert not client.has_edition("nothere", 2024)


def test_results_are_posted_like_the_legacy_scraper() -> None:
    site = standard_site()
    client = make_client(site)

    rows = client.results("transgrancanaria", 2023, "classic")

    assert rows is not None and len(rows) == 5
    post = site.requests[-1]
    assert post.method == "POST"
    assert post.content == b"course=classic&cat=scratch&from=1&to=1000000"


def test_runner_lookup() -> None:
    client = make_client(standard_site())

    runner = client.runner("transgrancanaria", 2023, "5")

    assert runner is not None and runner.identity is not None
    assert runner.identity.sex == "H"


def test_server_errors_are_retried_with_backoff() -> None:
    answers = iter([httpx.Response(503), httpx.Response(429), httpx.Response(200, content=b"{}")])
    site = FakeLiveTrail({("POST", "/phpFonctions/homeFunctions.php"): lambda _: next(answers)})
    sleeps: list[float] = []

    with pytest.raises(LiveTrailError, match="could not be read"):
        make_client(site, sleeps).list_events()

    assert len(site.requests) == 3
    assert sleeps == [2.5, 4.5]  # 2 s, 4 s, plus the (fixed) jitter


def test_retry_after_is_honoured() -> None:
    answers = iter(
        [httpx.Response(429, headers={"Retry-After": "30"}), httpx.Response(200, content=b"{}")]
    )
    site = FakeLiveTrail({("POST", "/phpFonctions/homeFunctions.php"): lambda _: next(answers)})
    sleeps: list[float] = []

    with pytest.raises(LiveTrailError):
        make_client(site, sleeps).list_events()

    assert sleeps == [30.0]


def test_connection_errors_give_up_after_three_retries() -> None:
    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no route", request=request)

    site = FakeLiveTrail({("POST", "/phpFonctions/homeFunctions.php"): down})
    sleeps: list[float] = []

    with pytest.raises(LiveTrailError, match="could not be reached"):
        make_client(site, sleeps).list_events()

    assert len(site.requests) == 4
    assert sleeps == [2.5, 4.5, 8.5]


def test_persistent_errors_are_reported() -> None:
    site = FakeLiveTrail(
        {("POST", "/phpFonctions/homeFunctions.php"): lambda _: httpx.Response(500)}
    )

    with pytest.raises(LiveTrailError, match="answered 500"):
        make_client(site).list_events()


def test_redirects_to_other_hosts_are_refused() -> None:
    def away(_: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"Location": "https://169.254.169.254/latest"})

    site = FakeLiveTrail({("POST", "/phpFonctions/homeFunctions.php"): away})

    with pytest.raises(LiveTrailError, match="Refusing"):
        make_client(site).list_events()
    assert len(site.requests) == 1


def test_rate_limiter_spaces_requests() -> None:
    now = [100.0]
    sleeps: list[float] = []

    def sleep(seconds: float) -> None:
        sleeps.append(seconds)
        now[0] += seconds

    limiter = RateLimiter(2.0, clock=lambda: now[0], sleep=sleep)
    for _ in range(3):
        limiter.wait()
    now[0] += 5  # idle: no waiting afterwards
    limiter.wait()

    assert sleeps == [0.5, 0.5]


def test_rate_limiter_is_shared_by_clients() -> None:
    now = [0.0]
    sleeps: list[float] = []

    def sleep(seconds: float) -> None:
        sleeps.append(seconds)
        now[0] += seconds

    limiter = RateLimiter(1.0, clock=lambda: now[0], sleep=sleep)
    site = standard_site()
    first, second = (
        LiveTrailClient(
            make_http_client(
                user_agent="t", timeout_seconds=1, transport=httpx.MockTransport(site.handle)
            ),
            limiter,
        )
        for _ in range(2)
    )

    first.list_events()
    second.list_events()
    first.list_event_years()

    assert sleeps == [1.0, 1.0]


# --- Edition schedule (home page) ----------------------------------------------------------


def test_the_schedule_of_an_edition() -> None:
    # Ultra Pirineu 2026 as LiveTrail serves it (podium names removed). The 21K was cancelled:
    # never launched, no finishers. "nit" is listed here but not in passages.php.
    schedule = parse_schedule(fixture("home_ultrapirineu_2026.xml"))

    assert schedule == {
        "sup": RaceSchedule(datetime(2026, 10, 3, 5, 30, tzinfo=UTC), True, True),
        "mp": RaceSchedule(datetime(2026, 10, 3, 8, 0, tzinfo=UTC), True, True),
        "mitjap": RaceSchedule(datetime(2026, 10, 4, 9, 30, tzinfo=UTC), False, False),
        "nit": RaceSchedule(datetime(2026, 10, 2, 18, 30, tzinfo=UTC), False, False),
    }


def test_old_editions_have_no_schedule() -> None:
    assert parse_schedule(HOME_PAGE) is None
    assert parse_schedule(b"<d><e id='classic'><msg /></e></d>") is None


def test_unreadable_schedule_values_read_as_unknown() -> None:
    page = b'<d><e id="classic"><info dtdep="soon" launched="?" /></e></d>'

    assert parse_schedule(page) == {"classic": RaceSchedule(None, None, None)}


def test_the_client_reads_the_schedule_from_the_home_page() -> None:
    site = FakeLiveTrail()
    site.pages[("GET", "/histo/ultrapirineu_2026/")] = fixture("home_ultrapirineu_2026.xml")

    schedule = make_client(site).schedule("ultrapirineu", 2026)

    assert schedule is not None and schedule["sup"].launched is True
    assert site.paths() == ["/histo/ultrapirineu_2026/"]
