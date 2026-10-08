"""Admin ingestion runs and users' race imports: authorization, CSRF, IDOR, rate limit."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from mltrail.db.models import AuditLog, IngestionKind, IngestionRun, RunStatus, UserRole
from mltrail.ingestion import runs
from tests.api.helpers import login, make_user
from tests.api.seed import seed_race

RUNS = "/api/admin/ingestion-runs"
IMPORT = {"event_code": "transgrancanaria", "year": 2023, "race_code": "classic"}


@pytest.fixture
def admin_csrf(client: TestClient, db_session: Session) -> str:
    make_user(db_session, "root", role=UserRole.ADMIN)
    return login(client, "root")


@pytest.fixture
def user_csrf(client: TestClient, db_session: Session) -> str:
    make_user(db_session, "ana")
    return login(client, "ana")


# --- Admin --------------------------------------------------------------------------------


def test_admins_queue_and_list_runs(
    client: TestClient, admin_csrf: str, db_session: Session
) -> None:
    sync = client.post(RUNS, json={"kind": "sync_catalog"}, headers={"X-CSRF-Token": admin_csrf})
    imported = client.post(
        RUNS, json={"kind": "import_race", "params": IMPORT}, headers={"X-CSRF-Token": admin_csrf}
    )

    assert sync.status_code == 202, sync.text
    assert sync.json()["params"] == {"probe_current_year": True}
    assert sync.json()["status"] == "queued" and sync.json()["created_by"] == "root"
    assert imported.status_code == 202
    listed = client.get(RUNS).json()
    assert [r["kind"] for r in listed["items"]] == ["import_race", "sync_catalog"]
    assert listed["active"] is True and listed["next_cursor"] is None
    one = client.get(f"{RUNS}/{imported.json()['id']}").json()
    assert one["params"] == IMPORT
    actions = db_session.scalars(select(AuditLog.action)).all()
    assert actions.count("admin.ingestion.enqueue") == 2


def test_queueing_the_same_job_returns_the_queued_run(client: TestClient, admin_csrf: str) -> None:
    body = {"kind": "import_race", "params": IMPORT}
    first = client.post(RUNS, json=body, headers={"X-CSRF-Token": admin_csrf}).json()
    second = client.post(RUNS, json=body, headers={"X-CSRF-Token": admin_csrf}).json()

    assert first["id"] == second["id"]


def test_the_run_list_pages(client: TestClient, admin_csrf: str, db_session: Session) -> None:
    for year in range(2020, 2025):
        runs.enqueue(db_session, IngestionKind.IMPORT_RACE, IMPORT | {"year": year})

    first = client.get(RUNS, params={"limit": 3}).json()
    second = client.get(RUNS, params={"limit": 3, "cursor": first["next_cursor"]}).json()

    assert [r["params"]["year"] for r in first["items"]] == [2024, 2023, 2022]
    assert [r["params"]["year"] for r in second["items"]] == [2021, 2020]
    assert second["next_cursor"] is None


def test_runs_show_progress_counters_and_errors(
    client: TestClient, admin_csrf: str, db_session: Session
) -> None:
    run, _ = runs.enqueue(db_session, IngestionKind.SYNC_CATALOG, {})
    runs.claim(db_session, run.id)
    runs.checkpoint(
        db_session,
        run.id,
        progress=0.25,
        message="Checked 1 of 4 new editions",
        counters={"races_queued": 3},
        new_errors=["utmb 2024: race code 'a b' is not importable."],
    )

    body = client.get(f"{RUNS}/{run.id}").json()

    assert body["status"] == "running" and body["progress"] == 0.25
    assert body["counters"] == {"races_queued": 3}
    assert body["errors"] == ["utmb 2024: race code 'a b' is not importable."]
    assert body["created_by"] is None


@pytest.mark.parametrize(
    "body",
    [
        {"kind": "import_race", "params": IMPORT | {"event_code": "../../etc"}},
        {"kind": "import_race", "params": IMPORT | {"race_code": "x&to=1"}},
        {"kind": "import_race", "params": IMPORT | {"year": 1850}},
        {"kind": "import_race", "params": IMPORT | {"url": "https://evil.example"}},
        {"kind": "import_race"},
        {"kind": "vacuum", "params": {}},
        {"kind": "backfill_categories", "params": {"race_id": 0}},
    ],
)
def test_invalid_jobs_are_refused(client: TestClient, admin_csrf: str, body: object) -> None:
    response = client.post(RUNS, json=body, headers={"X-CSRF-Token": admin_csrf})

    assert response.status_code == 422, response.text


def test_backfilling_an_unknown_race_is_404(
    client: TestClient, admin_csrf: str, db_session: Session
) -> None:
    unknown = client.post(
        RUNS,
        json={"kind": "backfill_categories", "params": {"race_id": 999999}},
        headers={"X-CSRF-Token": admin_csrf},
    )
    race = seed_race(db_session).race
    known = client.post(
        RUNS,
        json={"kind": "backfill_categories", "params": {"race_id": race.id}},
        headers={"X-CSRF-Token": admin_csrf},
    )

    assert unknown.status_code == 404
    assert known.status_code == 202


def test_admins_cancel_runs(client: TestClient, admin_csrf: str, db_session: Session) -> None:
    queued = client.post(
        RUNS, json={"kind": "sync_catalog"}, headers={"X-CSRF-Token": admin_csrf}
    ).json()

    cancelled = client.delete(f"{RUNS}/{queued['id']}", headers={"X-CSRF-Token": admin_csrf})

    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    again = client.delete(f"{RUNS}/{queued['id']}", headers={"X-CSRF-Token": admin_csrf})
    assert again.status_code == 409
    missing = client.delete(f"{RUNS}/999999", headers={"X-CSRF-Token": admin_csrf})
    assert missing.status_code == 404
    assert "admin.ingestion.cancel" in db_session.scalars(select(AuditLog.action)).all()


def test_cancelling_a_running_run_asks_it_to_stop(
    client: TestClient, admin_csrf: str, db_session: Session
) -> None:
    run, _ = runs.enqueue(db_session, IngestionKind.SYNC_CATALOG, {})
    runs.claim(db_session, run.id)

    body = client.delete(f"{RUNS}/{run.id}", headers={"X-CSRF-Token": admin_csrf}).json()

    assert body["status"] == "running" and body["cancel_requested"] is True


def test_unsafe_requests_need_the_csrf_token(client: TestClient, admin_csrf: str) -> None:
    assert client.post(RUNS, json={"kind": "sync_catalog"}).status_code == 403
    assert client.delete(f"{RUNS}/1").status_code == 403


@pytest.mark.parametrize(
    ("method", "path"),
    [("GET", RUNS), ("GET", f"{RUNS}/1"), ("POST", RUNS), ("DELETE", f"{RUNS}/1")],
)
def test_admin_endpoints_are_hidden_from_users(
    client: TestClient, user_csrf: str, method: str, path: str
) -> None:
    response = client.request(
        method,
        path,
        json={"kind": "sync_catalog"} if method == "POST" else None,
        headers={"X-CSRF-Token": user_csrf},
    )

    assert response.status_code == 404


def test_admin_endpoints_need_a_session(client: TestClient) -> None:
    assert client.get(RUNS).status_code == 401


# --- Users' imports -----------------------------------------------------------------------


def test_users_queue_imports_and_follow_them(
    client: TestClient, user_csrf: str, db_session: Session
) -> None:
    response = client.post("/api/imports", json=IMPORT, headers={"X-CSRF-Token": user_csrf})

    assert response.status_code == 202, response.text
    run_id = response.json()["run_id"]
    body = client.get(f"/api/imports/{run_id}").json()
    assert body["status"] == "queued" and body["race_id"] is None
    assert (body["event_code"], body["year"], body["race_code"]) == (
        "transgrancanaria",
        2023,
        "classic",
    )
    # Asking again while it's queued gives the same run.
    again = client.post("/api/imports", json=IMPORT, headers={"X-CSRF-Token": user_csrf})
    assert again.json()["run_id"] == run_id

    runs.finish(db_session, run_id, status=RunStatus.SUCCEEDED, result={"race_id": 7})
    db_session.expire_all()
    done = client.get(f"/api/imports/{run_id}").json()
    assert done["status"] == "succeeded" and done["race_id"] == 7
    assert "import.request" in db_session.scalars(select(AuditLog.action)).all()


def test_races_already_in_mltrail_are_refused(
    client: TestClient, user_csrf: str, db_session: Session
) -> None:
    seeded = seed_race(db_session)

    response = client.post(
        "/api/imports",
        json={"event_code": "utmb", "year": 2024, "race_code": "ccc"},
        headers={"X-CSRF-Token": user_csrf},
    )

    assert response.status_code == 409
    assert response.json()["type"].endswith("/race-exists")
    assert response.json()["race_id"] == seeded.race.id


def test_admins_may_reimport(client: TestClient, admin_csrf: str, db_session: Session) -> None:
    seed_race(db_session)

    response = client.post(
        "/api/imports",
        json={"event_code": "utmb", "year": 2024, "race_code": "ccc"},
        headers={"X-CSRF-Token": admin_csrf},
    )

    assert response.status_code == 202


def test_users_import_ten_races_a_day(
    client: TestClient, user_csrf: str, db_session: Session
) -> None:
    for k in range(10):
        response = client.post(
            "/api/imports",
            json=IMPORT | {"race_code": f"race{k}"},
            headers={"X-CSRF-Token": user_csrf},
        )
        assert response.status_code == 202, response.text

    refused = client.post(
        "/api/imports", json=IMPORT | {"race_code": "one-more"}, headers={"X-CSRF-Token": user_csrf}
    )

    assert refused.status_code == 429
    assert 0 < int(refused.headers["Retry-After"]) <= 24 * 3600
    # Imports older than a day no longer count.
    db_session.execute(
        update(IngestionRun).values(created_at=datetime.now(UTC) - timedelta(days=2))
    )
    later = client.post(
        "/api/imports", json=IMPORT | {"race_code": "one-more"}, headers={"X-CSRF-Token": user_csrf}
    )
    assert later.status_code == 202


def test_imports_are_validated(client: TestClient, user_csrf: str) -> None:
    for body in (
        IMPORT | {"event_code": "UTMB/../x"},
        IMPORT | {"race_code": ""},
        IMPORT | {"year": "soon"},
        {"event_code": "utmb", "year": 2024},
    ):
        response = client.post("/api/imports", json=body, headers={"X-CSRF-Token": user_csrf})
        assert response.status_code == 422, body


def test_users_only_see_their_own_imports(
    app: FastAPI, client: TestClient, user_csrf: str, db_session: Session
) -> None:
    mine = client.post("/api/imports", json=IMPORT, headers={"X-CSRF-Token": user_csrf}).json()
    make_user(db_session, "bea")
    sync, _ = runs.enqueue(db_session, IngestionKind.SYNC_CATALOG, {})

    with TestClient(app) as other:
        bea_csrf = login(other, "bea")
        assert other.get(f"/api/imports/{mine['run_id']}").status_code == 404
        # Not an import at all: also 404.
        assert other.get(f"/api/imports/{sync.id}").status_code == 404
        # The same race, queued by someone else: refused rather than leaking their run id.
        taken = other.post("/api/imports", json=IMPORT, headers={"X-CSRF-Token": bea_csrf})
        assert taken.status_code == 409
        assert taken.json()["type"].endswith("/import-in-flight")
    assert client.get(f"/api/imports/{mine['run_id']}").status_code == 200


def test_admins_see_every_import(
    app: FastAPI, client: TestClient, user_csrf: str, db_session: Session
) -> None:
    mine = client.post("/api/imports", json=IMPORT, headers={"X-CSRF-Token": user_csrf}).json()
    make_user(db_session, "root", role=UserRole.ADMIN)

    with TestClient(app) as admin:
        login(admin, "root")
        assert admin.get(f"/api/imports/{mine['run_id']}").status_code == 200


def test_imports_need_a_session_and_csrf(client: TestClient, user_csrf: str) -> None:
    assert client.post("/api/imports", json=IMPORT).status_code == 403
    with TestClient(client.app) as anonymous:
        assert anonymous.post("/api/imports", json=IMPORT).status_code == 401
        assert anonymous.get("/api/imports/1").status_code == 401
