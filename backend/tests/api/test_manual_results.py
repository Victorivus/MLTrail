"""Results added by hand: validation, editing, training, and above all privacy. A manual
result, its race and its event exist for their owner only; to anyone else (and to the public
catalog, even for the owner) they answer exactly like rows that don't exist."""

import json
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from mltrail.db.models import (
    Event,
    Race,
    Result,
    Source,
    User,
    UserResult,
    UserRole,
)
from mltrail.ingestion.sync import editions_to_recheck, known_editions
from mltrail.ml import registry
from tests.api.helpers import login, make_user
from tests.api.seed import seed_race
from tests.api.test_me import claim, seed_races

MANUAL = "/api/me/results/manual"

BODY: dict[str, Any] = {
    "event_name": "Ultra des Fagnes",
    "race_name": "Fagnes 100",
    "race_date": "2024-06-15",
    "distance_km": 100.5,
    "elevation_gain_m": 2400,
    "status": "finished",
    "finish_seconds": 15 * 3600 + 120,
    "position": 42,
    "finishers": 380,
    "country": "Belgium",
}


@pytest.fixture
def csrf(client: TestClient, db_session: Session) -> str:
    make_user(db_session)
    return login(client)


def add(client: TestClient, csrf: str, **changes: Any) -> dict[str, Any]:
    response = client.post(MANUAL, json=BODY | changes, headers={"X-CSRF-Token": csrf})
    assert response.status_code == 201, response.text
    item: dict[str, Any] = response.json()
    return item


def rows_of(db: Session, result_id: int) -> tuple[Result, Race, Event]:
    row = db.execute(
        select(Result, Race, Event)
        .join(Race, Race.id == Result.race_id)
        .join(Event, Event.id == Race.event_id)
        .where(Result.id == result_id)
    ).one()
    return row[0], row[1], row[2]


# --- Adding, editing, deleting -------------------------------------------------------------


def test_add_a_result_by_hand(client: TestClient, db_session: Session, csrf: str) -> None:
    item = add(client, csrf)

    assert item["source"] == "manual"
    assert item["include_in_training"] is False
    assert item["race_name"] == "Fagnes 100"
    assert item["event"]["name"] == "Ultra des Fagnes"
    assert item["event"]["year"] == 2024
    assert item["event"]["country"] == "Belgium"
    assert item["race_start_at"] == "2024-06-15T00:00:00Z"
    assert item["distance_km"] == 100.5
    assert item["elevation_gain_m"] == 2400
    assert item["status"] == "finished"
    assert item["finish_seconds"] == 15 * 3600 + 120
    # The field size the user reported, not the one row MLTrail has of the race.
    assert (item["position"], item["finishers"]) == (42, 380)
    assert client.get("/api/me/results").json()["items"] == [item]

    result, race, event = rows_of(db_session, item["result_id"])
    user = db_session.scalar(select(User).where(User.username == "ana"))
    assert user is not None
    for row in (result, race, event):
        assert row.source is Source.MANUAL
        assert row.owner_user_id == user.id
    assert event.code.startswith("manual-") and race.code.startswith("manual-")


def test_names_are_trimmed_and_optional_fields_can_be_left_out(
    client: TestClient, csrf: str
) -> None:
    body = {k: v for k, v in BODY.items() if k not in ("position", "finishers", "country")}
    body["event_name"] = "  Ultra des Fagnes  "
    response = client.post(MANUAL, json=body, headers={"X-CSRF-Token": csrf})

    assert response.status_code == 201, response.text
    item = response.json()
    assert item["event"]["name"] == "Ultra des Fagnes"
    assert (item["position"], item["finishers"], item["event"]["country"]) == (None, 0, None)


def test_any_language_is_fine(client: TestClient, csrf: str) -> None:
    # Stored as typed; the UI escapes it like any other text.
    item = add(
        client,
        csrf,
        event_name="Ultra-Trail du Mont-Blanc® — Chamonix",
        race_name="<b>Ñandú</b> 山道 'x' & \"y\"",
    )

    assert item["race_name"] == "<b>Ñandú</b> 山道 'x' & \"y\""


def test_not_a_number_is_refused(client: TestClient, csrf: str) -> None:
    for raw in ("NaN", "Infinity"):
        body = json.dumps(BODY).replace('"distance_km": 100.5', f'"distance_km": {raw}')
        response = client.post(
            MANUAL,
            content=body,
            headers={"X-CSRF-Token": csrf, "Content-Type": "application/json"},
        )

        assert response.status_code == 422, raw


def test_a_dnf(client: TestClient, csrf: str) -> None:
    item = add(client, csrf, status="dnf", finish_seconds=None, position=None)

    assert (item["status"], item["finish_seconds"], item["position"]) == ("dnf", None, None)


TOO_LATE = (datetime.now(UTC).date() + timedelta(days=3)).isoformat()


@pytest.mark.parametrize(
    "changes",
    [
        {"event_name": ""},
        {"event_name": "   "},
        {"event_name": "x" * 121},
        {"race_name": "Fagnes\x00100"},
        {"race_name": "Fagnes\n100"},
        {"race_name": "Fagnes\x85100"},
        {"race_name": "Fagnes ‮001"},
        {"country": "⁦Belgium"},
        {"race_name": None},
        {"race_date": "1969-12-31"},
        {"race_date": TOO_LATE},
        {"race_date": "not a date"},
        {"distance_km": 0},
        {"distance_km": -5},
        {"distance_km": 1001},
        {"elevation_gain_m": -1},
        {"elevation_gain_m": 50_001},
        {"status": "dns"},
        {"status": "unknown"},
        {"finish_seconds": None},
        {"finish_seconds": 0},
        {"finish_seconds": 14 * 24 * 3600 + 1},
        {"position": 0},
        {"position": 381},
        {"finishers": 0},
        {"country": "x" * 61},
        {"status": "dnf", "position": None},  # a DNF with a finish time
        {"status": "dnf", "finish_seconds": None},  # a DNF with a position
        {"status": "dnf", "finish_seconds": None, "position": None, "sex_position": 3},
        {"sex_position": 0},
        {"category_finishers": 100_001},
        {"sex_position": 13, "sex_finishers": 12},  # past the sex's field
        {"category_position": 9, "category_finishers": 8},  # past the category's field
        {"sex_position": 43},  # past the overall position (42)
        {"category_position": 43},
        {"sex_finishers": 381},  # more than the race's finishers (380)
        {"category_finishers": 381},
        # Mass assignment: ownership, source and training are never the client's to set.
        {"owner_user_id": 1},
        {"source": "livetrail"},
        {"include_in_training": True},
        {"bib": "12"},
    ],
)
def test_invalid_manual_results_are_refused(
    client: TestClient, db_session: Session, csrf: str, changes: dict[str, Any]
) -> None:
    response = client.post(MANUAL, json=BODY | changes, headers={"X-CSRF-Token": csrf})

    assert response.status_code == 422, response.text
    assert client.get("/api/me/results").json()["items"] == []


def test_sex_and_category_places_with_their_field_sizes(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    ranks = {
        "sex_position": 9,
        "sex_finishers": 61,
        "category_position": 3,
        "category_finishers": 18,
    }
    item = add(client, csrf, **ranks)

    assert {key: item[key] for key in ranks} == ranks
    result, _, _ = rows_of(db_session, item["result_id"])
    assert (result.sex_position, result.reported_sex_finishers) == (9, 61)
    assert (result.category_position, result.reported_category_finishers) == (3, 18)

    # Each is optional, and an edit can clear one.
    edited = client.patch(
        f"{MANUAL}/{item['result_id']}",
        json={"category_position": None, "category_finishers": None},
        headers={"X-CSRF-Token": csrf},
    ).json()
    assert (edited["sex_position"], edited["category_position"]) == (9, None)
    assert edited["category_finishers"] is None


def test_imported_results_report_no_sex_or_category_field_size(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    seeded = seed_race(db_session)
    result = next(iter(seeded.results.values()))
    claim(client, csrf, [result.id])

    item = client.get("/api/me/results").json()["items"][0]

    assert (item["sex_finishers"], item["category_finishers"]) == (None, None)
    assert item["sex_position"] == result.sex_position


def test_adding_needs_a_login_and_csrf(client: TestClient, db_session: Session) -> None:
    assert client.post(MANUAL, json=BODY).status_code == 401
    make_user(db_session)
    login(client)
    assert client.post(MANUAL, json=BODY).status_code == 403


def test_edit_a_manual_result(client: TestClient, db_session: Session, csrf: str) -> None:
    item = add(client, csrf)

    response = client.patch(
        f"{MANUAL}/{item['result_id']}",
        json={"race_name": "Fagnes 100 (new course)", "race_date": "2023-06-17", "finishers": 400},
        headers={"X-CSRF-Token": csrf},
    )

    assert response.status_code == 200, response.text
    edited = response.json()
    assert edited["race_name"] == "Fagnes 100 (new course)"
    assert edited["race_start_at"] == "2023-06-17T00:00:00Z"
    assert edited["event"]["year"] == 2023
    assert edited["finishers"] == 400
    # Untouched fields keep their values.
    assert edited["finish_seconds"] == BODY["finish_seconds"]
    assert edited["event"]["name"] == BODY["event_name"]


def test_edits_are_checked_against_the_whole_result(client: TestClient, csrf: str) -> None:
    item = add(client, csrf)
    url = f"{MANUAL}/{item['result_id']}"
    headers = {"X-CSRF-Token": csrf}

    # Still has a finish time and a position: not a valid DNF.
    assert client.patch(url, json={"status": "dnf"}, headers=headers).status_code == 422
    assert client.patch(url, json={"finishers": 10}, headers=headers).status_code == 422
    assert client.patch(url, json={"event_name": None}, headers=headers).status_code == 422
    assert client.patch(url, json={"owner_user_id": 2}, headers=headers).status_code == 422
    dnf = client.patch(
        url,
        json={"status": "dnf", "finish_seconds": None, "position": None},
        headers=headers,
    )
    assert dnf.status_code == 200, dnf.text
    assert dnf.json()["status"] == "dnf"


def test_deleting_a_manual_result_deletes_its_race_and_event(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    item = add(client, csrf)
    result, race, event = rows_of(db_session, item["result_id"])
    ids = (result.id, race.id, event.id)

    response = client.delete(f"/api/me/results/{item['result_id']}", headers={"X-CSRF-Token": csrf})

    assert response.status_code == 204
    db_session.expire_all()
    assert db_session.get(Result, ids[0]) is None
    assert db_session.get(Race, ids[1]) is None
    assert db_session.get(Event, ids[2]) is None
    assert client.get("/api/me/results").json()["items"] == []


def test_deleting_the_owner_deletes_their_manual_rows(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    item = add(client, csrf)
    result, race, event = rows_of(db_session, item["result_id"])
    ids = (result.id, race.id, event.id)
    user = db_session.scalar(select(User).where(User.username == "ana"))

    db_session.delete(user)
    db_session.flush()
    db_session.expire_all()

    assert db_session.get(Result, ids[0]) is None
    assert db_session.get(Race, ids[1]) is None
    assert db_session.get(Event, ids[2]) is None


def test_manual_results_per_user_are_capped(
    client: TestClient, csrf: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("mltrail.api.me.MAX_MANUAL_RESULTS", 2)
    add(client, csrf)
    add(client, csrf)

    response = client.post(MANUAL, json=BODY, headers={"X-CSRF-Token": csrf})

    assert response.status_code == 409


# --- Training and profile -----------------------------------------------------------------


def test_a_manual_result_cannot_be_used_for_training(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    item = add(client, csrf)
    url = f"/api/me/results/{item['result_id']}"

    refused = client.patch(url, json={"include_in_training": True}, headers={"X-CSRF-Token": csrf})
    off = client.patch(url, json={"include_in_training": False}, headers={"X-CSRF-Token": csrf})

    assert refused.status_code == 422
    assert "no split times" in refused.json()["detail"]
    assert off.status_code == 200


def test_training_never_selects_manual_results(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    public = seed_races(db_session, races=2)
    claim(client, csrf, public)
    item = add(client, csrf)
    # Even if the flag were set behind the API's back.
    for row in db_session.scalars(select(UserResult)):
        row.include_in_training = True
    db_session.flush()
    user = db_session.scalar(select(User).where(User.username == "ana"))
    assert user is not None

    selection = registry.training_selection(db_session, user_id=user.id)

    assert sorted(selection) == sorted(public)
    assert item["result_id"] not in selection


def test_manual_and_imported_results_are_listed_together(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    public = seed_races(db_session, races=1, runners=3)
    claim(client, csrf, public)
    item = add(client, csrf)

    items = client.get("/api/me/results").json()["items"]

    assert {i["result_id"]: i["source"] for i in items} == {
        public[0]: "livetrail",
        item["result_id"]: "manual",
    }
    imported = next(i for i in items if i["source"] == "livetrail")
    assert imported["finishers"] == 3


# --- Privacy ------------------------------------------------------------------------------


@pytest.fixture
def anas_result(client: TestClient, db_session: Session, csrf: str) -> dict[str, Any]:
    """Ana's manual result, under a name that would match searches if it were public."""
    item = add(client, csrf)
    result, _, _ = rows_of(db_session, item["result_id"])
    result.surname, result.name = "GARCÍA", "José"
    db_session.flush()
    return item


@pytest.fixture
def ben(app: FastAPI, db_session: Session) -> Iterator[tuple[TestClient, str]]:
    make_user(db_session, "ben")
    with TestClient(app) as client:
        yield client, login(client, "ben")


def test_others_cannot_see_or_touch_a_manual_result(
    db_session: Session, anas_result: dict[str, Any], ben: tuple[TestClient, str]
) -> None:
    client, csrf = ben
    result_id = anas_result["result_id"]
    headers = {"X-CSRF-Token": csrf}

    assert client.get("/api/me/results").json()["items"] == []
    assert (
        client.post(
            "/api/me/results", json={"result_ids": [result_id]}, headers=headers
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/api/me/results/{result_id}", json={"include_in_training": False}, headers=headers
        ).status_code
        == 404
    )
    edit = client.patch(f"{MANUAL}/{result_id}", json={"race_name": "Mine now"}, headers=headers)
    assert edit.status_code == 404
    assert edit.json()["detail"] == "That result isn't one of yours."
    assert client.delete(f"/api/me/results/{result_id}", headers=headers).status_code == 404
    assert client.delete(f"{MANUAL}/{result_id}", headers=headers).status_code in (404, 405)

    db_session.expire_all()
    result, race, _ = rows_of(db_session, result_id)
    assert race.name == BODY["race_name"]
    assert db_session.scalar(select(UserResult).where(UserResult.result_id == result.id))


def test_imported_results_are_never_edited_or_deleted(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    [public] = seed_races(db_session, races=1)
    claim(client, csrf, [public])
    headers = {"X-CSRF-Token": csrf}

    edit = client.patch(f"{MANUAL}/{public}", json={"race_name": "Renamed"}, headers=headers)
    unclaimed = client.delete(f"/api/me/results/{public}", headers=headers)

    assert edit.status_code == 404
    assert unclaimed.status_code == 204
    db_session.expire_all()
    result, race, _ = rows_of(db_session, public)
    assert race.name == "50K" and result.source is Source.LIVETRAIL


def test_manual_rows_stay_out_of_the_catalog(
    client: TestClient,
    db_session: Session,
    anas_result: dict[str, Any],
    ben: tuple[TestClient, str],
) -> None:
    result, race, event = rows_of(db_session, anas_result["result_id"])
    seed_race(db_session)  # a public José GARCÍA, so the searches below do find someone
    # The owner and everyone else alike: the catalog is public, and manual rows aren't in it.
    for viewer in (client, ben[0]):
        events = viewer.get("/api/events").json()["items"]
        assert event.id not in [e["id"] for e in events]
        assert viewer.get("/api/events", params={"q": "fagnes"}).json()["items"] == []
        assert viewer.get("/api/events", params={"year": 2024}).json()["items"] != []
        assert all(
            e["id"] != event.id
            for e in viewer.get("/api/events", params={"year": 2024}).json()["items"]
        )
        assert viewer.get(f"/api/events/{event.id}").status_code == 404
        for path in (f"/api/races/{race.id}", f"/api/races/{race.id}/results"):
            assert viewer.get(path).status_code == 404
        assert viewer.get(f"/api/races/{race.id}/stats").status_code == 404
        lookup = viewer.get(
            "/api/races/lookup", params={"event": event.code, "year": 2024, "race": race.code}
        )
        assert lookup.status_code == 404
        hits = viewer.get("/api/results/search", params={"q": "garcia jose"}).json()["items"]
        assert hits and result.id not in [h["result_id"] for h in hits]
        latest = viewer.get("/api/events/latest").json()["items"]
        assert latest and event.code not in [e["code"] for e in latest]
        edition = viewer.get("/api/events/edition", params={"code": event.code, "year": 2024})
        assert edition.status_code == 404

    years = client.get("/api/events/years").json()["items"]
    assert years == [{"year": 2024, "events": 1}, {"year": 2023, "events": 1}]


def test_manual_races_cannot_be_planned_or_predicted(
    client: TestClient, db_session: Session, csrf: str, anas_result: dict[str, Any]
) -> None:
    _, race, _ = rows_of(db_session, anas_result["result_id"])
    headers = {"X-CSRF-Token": csrf}

    objective = client.post(
        f"/api/races/{race.id}/objective", json={"finish_seconds": 3600}, headers=headers
    )
    prediction = client.post("/api/predictions", json={"race_id": race.id}, headers=headers)

    assert objective.status_code == 404
    assert prediction.status_code == 404


def test_manual_results_are_never_suggested(
    client: TestClient,
    db_session: Session,
    csrf: str,
    anas_result: dict[str, Any],
    ben: tuple[TestClient, str],
) -> None:
    seeded = seed_race(db_session)
    garcia = seeded.results["1"]  # José GARCÍA, like Ana's manual result
    ben_client, ben_csrf = ben
    claim(ben_client, ben_csrf, [garcia.id])

    assert ben_client.get("/api/me/results/suggestions").json()["items"] == []
    # Nor to their owner, who claimed it already (and suggestions are catalog-only).
    claim(client, csrf, [seeded.results["2"].id])
    suggested = client.get("/api/me/results/suggestions").json()["items"]
    assert anas_result["result_id"] not in [s["result_id"] for s in suggested]


# --- The schema and ingestion keep manual rows apart ---------------------------------------


def test_the_schema_keeps_manual_codes_apart(db_session: Session) -> None:
    user = make_user(db_session)
    cases: list[dict[str, Any]] = [
        # A user's row without the manual prefix could take a LiveTrail key.
        {"code": "utmb", "source": Source.MANUAL, "owner_user_id": user.id},
        # And LiveTrail never takes a manual code.
        {"code": "manual-abc", "source": Source.LIVETRAIL},
        # Owned rows are never LiveTrail's, and user-made rows always have an owner.
        {"code": "manual-abc", "source": Source.MANUAL},
        {"code": "utmb", "source": Source.LIVETRAIL, "owner_user_id": user.id},
    ]
    for values in cases:
        with pytest.raises(IntegrityError), db_session.begin_nested():
            db_session.add(Event(year=2024, name="x", **values))
            db_session.flush()


def test_ingestion_never_sees_manual_rows(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    item = add(client, csrf, race_date=datetime.now(UTC).date().isoformat())
    _, _, event = rows_of(db_session, item["result_id"])
    # Even an empty one, which the recheck would otherwise send to LiveTrail.
    db_session.delete(db_session.get(Result, item["result_id"]))
    db_session.flush()

    assert (event.code, event.year) not in known_editions(db_session)
    assert event.id not in [e for e, _, _ in editions_to_recheck(db_session, since_year=1970)]


def test_admins_cannot_backfill_a_manual_race(
    app: FastAPI, client: TestClient, db_session: Session, csrf: str
) -> None:
    item = add(client, csrf)
    _, race, _ = rows_of(db_session, item["result_id"])
    make_user(db_session, "root", role=UserRole.ADMIN)
    with TestClient(app) as admin:
        admin_csrf = login(admin, "root")
        response = admin.post(
            "/api/admin/ingestion-runs",
            json={"kind": "backfill_categories", "params": {"race_id": race.id}},
            headers={"X-CSRF-Token": admin_csrf},
        )

    assert response.status_code == 404
