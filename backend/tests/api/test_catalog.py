from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from mltrail.db.models import ControlPoint, Event, Race, Result, ResultStatus
from tests.api.helpers import login, make_user
from tests.api.seed import Seeded, seed_race


@pytest.fixture
def seeded(client: TestClient, db_session: Session) -> Seeded:
    make_user(db_session)
    login(client)
    return seed_race(db_session)


@pytest.mark.parametrize(
    "path",
    [
        "/api/events",
        "/api/events/latest",
        "/api/events/1",
        "/api/races/1",
        "/api/results/search?q=garcia",
    ],
)
def test_catalog_needs_a_login(client: TestClient, path: str) -> None:
    assert client.get(path).status_code == 401


def test_events_newest_first_with_race_counts(client: TestClient, seeded: Seeded) -> None:
    items = client.get("/api/events").json()["items"]

    assert [(e["code"], e["year"], e["race_count"]) for e in items] == [
        ("utmb", 2024, 1),
        ("tor", 2023, 1),
    ]


def test_event_search_ignores_accents(client: TestClient, seeded: Seeded) -> None:
    items = client.get("/api/events", params={"q": "geants"}).json()["items"]

    assert [e["code"] for e in items] == ["tor"]


def test_events_paginate(client: TestClient, seeded: Seeded, db_session: Session) -> None:
    db_session.add_all(Event(code=f"e{i}", year=2020, name=f"Event {i}") for i in range(5))
    db_session.flush()

    seen: list[str] = []
    cursor = None
    while True:
        params: dict[str, str | int] = {"limit": 3}
        if cursor:
            params["cursor"] = cursor
        page = client.get("/api/events", params=params).json()
        seen += [e["code"] for e in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break

    assert seen == ["utmb", "tor", "e0", "e1", "e2", "e3", "e4"]


def test_bad_cursor(client: TestClient, seeded: Seeded) -> None:
    assert client.get("/api/events", params={"cursor": "garbage"}).status_code == 422


def test_event_detail_lists_races(client: TestClient, seeded: Seeded) -> None:
    body = client.get(f"/api/events/{seeded.event.id}").json()

    assert body["name"] == "UTMB Mont-Blanc"
    assert [(r["code"], r["runners"], r["finishers"]) for r in body["races"]] == [("ccc", 4, 3)]


def test_unknown_ids_are_404(client: TestClient, seeded: Seeded) -> None:
    assert client.get("/api/events/999999").status_code == 404
    assert client.get("/api/races/999999").status_code == 404
    assert client.get("/api/races/999999/results").status_code == 404


def test_race_detail(client: TestClient, seeded: Seeded) -> None:
    body = client.get(f"/api/races/{seeded.race.id}").json()

    assert body["event"]["code"] == "utmb"
    assert body["start_at"] == "2024-08-30T09:00:00Z"
    assert [(cp["seq"], cp["code"], cp["distance_km"]) for cp in body["control_points"]] == [
        (1, "start", 0.0),
        (2, "a", 10.0),
        (3, "b", 30.0),
        (4, "finish", 100.0),
    ]


def test_legacy_link_lookup(client: TestClient, seeded: Seeded) -> None:
    found = client.get("/api/races/lookup", params={"event": "utmb", "year": 2024, "race": "ccc"})
    missing = client.get("/api/races/lookup", params={"event": "utmb", "year": 2019, "race": "x"})

    assert found.json() == {"race_id": seeded.race.id, "event_id": seeded.event.id}
    assert missing.status_code == 404


def test_results_are_columnar(client: TestClient, seeded: Seeded) -> None:
    body = client.get(f"/api/races/{seeded.race.id}/results").json()

    runners = body["runners"]
    assert runners["bib"] == ["1", "2", "4", "3"]  # by position, non-finishers last
    assert runners["status"] == ["finished", "finished", "finished", "dnf"]
    assert body["control_point_ids"] == [cp.id for cp in seeded.points]
    # splits[cp][runner]
    assert body["splits"][2] == [3600 + (72000 - 3600) // 2, 21600, 30000, None]
    assert body["interpolated"][2] == [True, False, False, False]
    assert body["splits"][3] == [72000, 86400, 108000, None]  # the DNF stopped after "a"
    assert runners["wave_offset_seconds"] == [None, 600, None, None]


def test_stats_use_finishers_recorded_passages(client: TestClient, seeded: Seeded) -> None:
    body = client.get(f"/api/races/{seeded.race.id}/stats").json()

    assert body["finishers"] == 3
    at_b = body["control_points"][2]
    assert at_b["runners"] == 2  # the interpolated passage doesn't count
    assert at_b["elapsed_seconds"]["p50"] == (21600 + 30000) / 2
    start = body["control_points"][0]
    assert start["pace_seconds_per_km"] is None


@pytest.mark.parametrize("q", ["garcia", "Garcia, José", "GARCIA JOSE", "garsia"])
def test_name_search_tolerates_accents_case_and_typos(
    client: TestClient, seeded: Seeded, q: str
) -> None:
    items = client.get("/api/results/search", params={"q": q}).json()["items"]

    assert items[0]["surname"] == "GARCÍA"
    assert items[0]["event"]["code"] == "utmb" and items[0]["race_name"] == "CCC"


@pytest.fixture
def namesakes(seeded: Seeded, db_session: Session) -> Seeded:
    """Runners whose names share words or trigrams with "NÀCHER CASTELLET Víctor"."""
    for bib, (surname, name) in enumerate(
        [
            ("BOCHER", "Victor"),
            ("LEBOUCHER", "Victor"),
            ("FAUCHER", "Victoria"),
            ("NACHER GARCIA", "Jose"),
            ("NÀCHER CASTELLET", "Víctor"),
            ("CASTELLET", "Olga"),
            ("VICTOR", "Hugo"),
        ],
        start=10,
    ):
        db_session.add(
            Result(
                race_id=seeded.race.id,
                bib=str(bib),
                surname=surname,
                name=name,
                status=ResultStatus.FINISHED,
            )
        )
    db_session.flush()
    return seeded


@pytest.mark.parametrize(
    "q",
    [
        "victor nacher",
        "nacher victor",
        "victor nacher castellet",
        "Víctor Nàcher Castellet",
        "castellet victor",
        "VICTOR, NACHER",
        "victor nacer",  # typo
        "victr nacher",  # typo
    ],
)
def test_name_search_ignores_word_order(client: TestClient, namesakes: Seeded, q: str) -> None:
    items = client.get("/api/results/search", params={"q": q}).json()["items"]

    assert (items[0]["surname"], items[0]["name"]) == ("NÀCHER CASTELLET", "Víctor")


def test_name_search_needs_every_word_to_match(client: TestClient, namesakes: Seeded) -> None:
    items = client.get("/api/results/search", params={"q": "victor nacher"}).json()["items"]

    names = [(i["surname"], i["name"]) for i in items]
    assert names[0] == ("NÀCHER CASTELLET", "Víctor")
    # A namesake on one word only doesn't match at all...
    assert ("NACHER GARCIA", "Jose") not in names
    assert ("VICTOR", "Hugo") not in names
    # ...and one that only looks like the other word ("bocher" ~ "nacher") ranks lower.
    assert names.index(("BOCHER", "Victor")) > 0


def test_name_search_ranks_whole_words_first(client: TestClient, namesakes: Seeded) -> None:
    items = client.get("/api/results/search", params={"q": "victor"}).json()["items"]

    names = [(i["surname"], i["name"]) for i in items]
    assert names.index(("FAUCHER", "Victoria")) > names.index(("NÀCHER CASTELLET", "Víctor"))
    assert names.index(("FAUCHER", "Victoria")) > names.index(("VICTOR", "Hugo"))
    assert ("CASTELLET", "Olga") not in names


def test_name_search_falls_back_to_the_whole_query(client: TestClient, seeded: Seeded) -> None:
    # No runner has "maria" in their name, but "GARCÍA José" is close to the whole query.
    items = client.get("/api/results/search", params={"q": "jose garcia maria"}).json()["items"]

    assert [i["surname"] for i in items] == ["GARCÍA"]


@pytest.mark.parametrize("q", ["- garcia", "j garcia", "garcia . jose"])
def test_name_search_ignores_stray_characters(client: TestClient, seeded: Seeded, q: str) -> None:
    items = client.get("/api/results/search", params={"q": q}).json()["items"]

    assert items[0]["surname"] == "GARCÍA"


def test_hidden_results_are_not_searchable(client: TestClient, seeded: Seeded) -> None:
    items = client.get("/api/results/search", params={"q": "hidden"}).json()["items"]

    assert items == []


def test_search_needs_two_characters(client: TestClient, seeded: Seeded) -> None:
    assert client.get("/api/results/search", params={"q": "g"}).status_code == 422


def test_name_search_uses_the_trigram_index(db_session: Session, seeded: Seeded) -> None:
    from mltrail.db.models import NAME_SEARCH_EXPR

    db_session.execute(text("SET LOCAL enable_seqscan = off"))
    plan = "\n".join(
        db_session.scalars(
            text(
                f"EXPLAIN SELECT id FROM results"
                f" WHERE f_unaccent(lower('garcia')) <% {NAME_SEARCH_EXPR}"
            )
        )
    )

    assert "results_name_trgm" in plan


def test_search_query_uses_the_trigram_index(db_session: Session, seeded: Seeded) -> None:
    from sqlalchemy import select

    from mltrail.catalog.queries import _folded, name_search_expr
    from mltrail.db.models import Result

    db_session.execute(text("SET LOCAL enable_seqscan = off"))
    # Every word of the query is a condition; all of them go to the index.
    statement = select(Result.id).where(
        _folded("garcia").op("<%")(name_search_expr), _folded("jose").op("<%")(name_search_expr)
    )
    compiled = statement.compile(db_session.get_bind())
    rows = db_session.connection().exec_driver_sql(f"EXPLAIN {compiled}", compiled.params)
    plan = "\n".join(row[0] for row in rows)

    assert "results_name_trgm" in plan


def test_objective_follows_the_closest_finisher(client: TestClient, seeded: Seeded) -> None:
    response = client.post(
        f"/api/races/{seeded.race.id}/objective",
        json={"finish_seconds": 80_000},
        headers={"X-CSRF-Token": client.get("/api/auth/me").json()["csrf_token"]},
    )

    body = response.json()
    assert response.status_code == 200, body
    assert body["reference"]["bib"] == "2"  # 86,400 s is closest to 80,000 s
    finish = body["control_points"][-1]
    assert finish["elapsed_seconds"] == 86_400
    # The target is the reference's splits scaled to end exactly at the requested time.
    assert finish["target_elapsed_seconds"] == 80_000
    first_leg = body["control_points"][1]
    assert first_leg["target_elapsed_seconds"] == round(4_800 * 80_000 / 86_400)
    # The window around the 2nd finisher holds the first three.
    assert finish["mean_elapsed_seconds"] == (72_000 + 86_400 + 108_000) // 3
    assert [p["control_point_id"] for p in body["control_points"]] == [
        cp.id for cp in seeded.points
    ]


def test_objective_needs_a_positive_time(client: TestClient, seeded: Seeded) -> None:
    csrf = client.get("/api/auth/me").json()["csrf_token"]
    response = client.post(
        f"/api/races/{seeded.race.id}/objective",
        json={"finish_seconds": 0},
        headers={"X-CSRF-Token": csrf},
    )

    assert response.status_code == 422


def test_years_with_events(client: TestClient, seeded: Seeded) -> None:
    items = client.get("/api/events/years").json()["items"]

    assert items == [{"year": 2024, "events": 1}, {"year": 2023, "events": 1}]


def test_race_summaries_carry_zone_and_coherence(client: TestClient, seeded: Seeded) -> None:
    race = client.get(f"/api/events/{seeded.event.id}").json()["races"][0]

    assert race["time_zone"] is None and race["is_coherent"] is None


def test_out_of_range_id_is_a_clean_400_not_500(client: TestClient, seeded: Seeded) -> None:
    # An integer id past the 64-bit range must not reach the database as an unhandled error.
    response = client.get("/api/races/99999999999999999999")

    assert response.status_code == 400
    body = response.json()
    assert body["status"] == 400
    assert "traceback" not in response.text.lower() and "psycopg" not in response.text.lower()


def test_latest_editions_one_entry_per_event_code(
    client: TestClient, seeded: Seeded, db_session: Session
) -> None:
    # An older UTMB edition, and a newer one announced without races yet: neither is listed.
    old = Event(code="utmb", year=2019, name="The North Face UTMB", country="France")
    empty = Event(code="utmb", year=2025, name="UTMB Mont-Blanc 2025", country="France")
    db_session.add_all([old, empty])
    db_session.flush()
    db_session.add(Race(event_id=old.id, code="utmb", name="UTMB", distance_km=170))
    occ = Race(event_id=seeded.event.id, code="occ", name="OCC", distance_km=56)
    db_session.add(occ)
    db_session.flush()
    # Only the point with both a distance and D+ counts.
    db_session.add_all(
        [
            ControlPoint(race_id=occ.id, seq=1, code="start", distance_km=0, elevation_gain_m=0),
            ControlPoint(race_id=occ.id, seq=2, code="a", distance_km=10),
        ]
    )
    db_session.flush()

    items = client.get("/api/events/latest").json()["items"]

    # Sorted by name: "Tor des Géants" before "UTMB Mont-Blanc".
    assert [(e["code"], e["year"], e["name"]) for e in items] == [
        ("tor", 2023, "Tor des Géants"),
        ("utmb", 2024, "UTMB Mont-Blanc"),
    ]
    tor, utmb = items
    # Every year with races, newest first: the empty 2025 edition isn't one.
    assert (tor["years"], utmb["years"]) == ([2023], [2024, 2019])
    # The Tor's race has no control points: listed, but there is nothing to predict on.
    assert [
        (r["name"], r["distance_km"], r["elevation_gain_m"], r["control_points"])
        for r in tor["races"]
    ] == [("Tor 330", 330.0, None, 0)]
    # Longest first, with their control point counts.
    assert [(r["id"], r["control_points"], r["elevation_gain_m"]) for r in utmb["races"]] == [
        (seeded.race.id, 4, 6000),
        (occ.id, 1, None),
    ]


def test_latest_editions_skip_events_without_races(
    client: TestClient, seeded: Seeded, db_session: Session
) -> None:
    db_session.add(Event(code="new", year=2026, name="Brand New Trail"))
    db_session.flush()

    codes = [e["code"] for e in client.get("/api/events/latest").json()["items"]]

    assert codes == ["tor", "utmb"]


def test_latest_editions_leave_out_withdrawn_races(
    client: TestClient, db_session: Session, seeded: Seeded
) -> None:
    def offered() -> list[int]:
        items = client.get("/api/events/latest").json()["items"]
        return [r["id"] for e in items for r in e["races"]]

    assert seeded.race.id in offered()
    seeded.race.withdrawn_at = datetime.now(UTC)
    db_session.flush()

    assert seeded.race.id not in offered()


def test_an_older_edition_for_the_picker(
    client: TestClient, seeded: Seeded, db_session: Session
) -> None:
    old = Event(code="utmb", year=2019, name="The North Face UTMB", country="France")
    db_session.add(old)
    db_session.flush()
    race = Race(event_id=old.id, code="utmb", name="UTMB", distance_km=170)
    gone = Race(event_id=old.id, code="gone", name="Gone", withdrawn_at=datetime.now(UTC))
    db_session.add_all([race, gone])
    db_session.flush()

    response = client.get("/api/events/edition", params={"code": "utmb", "year": 2019})

    assert response.status_code == 200, response.text
    edition = response.json()
    assert (edition["code"], edition["year"], edition["name"]) == (
        "utmb",
        2019,
        "The North Face UTMB",
    )
    assert [r["id"] for r in edition["races"]] == [race.id]
    assert edition["years"] == [2024, 2019]


@pytest.mark.parametrize(
    "params",
    [{"code": "utmb", "year": 2018}, {"code": "nope", "year": 2024}],
)
def test_a_missing_edition_is_404(
    client: TestClient, seeded: Seeded, params: dict[str, str | int]
) -> None:
    assert client.get("/api/events/edition", params=params).status_code == 404


def test_the_edition_endpoint_needs_a_login(client: TestClient) -> None:
    response = client.get("/api/events/edition", params={"code": "utmb", "year": 2024})
    assert response.status_code == 401
