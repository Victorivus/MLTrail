import random
import uuid

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, sessionmaker

from mltrail.db.models import (
    ControlPoint,
    Event,
    Model,
    ModelStatus,
    Race,
    Result,
    ResultStatus,
    TimingPoint,
)
from mltrail.ingestion.sqlite_import import rebuild_segment_features
from mltrail.jobs.worker import run_one
from mltrail.ml import training
from tests.api.helpers import login, make_user
from tests.ml.conftest import SMALL_GRID

KM = [0, 8, 15, 24, 33, 41, 50]
UP = [0, 600, 900, 1700, 2100, 2600, 3000]
DOWN = [0, 200, 900, 1100, 1900, 2300, 3000]


def seed_races(db: Session, races: int = 4, runners: int = 6) -> list[int]:
    """Races with full passages; returns one result id per race (the claimed ones)."""
    rng = random.Random(1)
    claimed = []
    for r in range(races):
        event = Event(code=f"trail{r}", year=2020 + r, name=f"Trail {r}")
        db.add(event)
        db.flush()
        race = Race(event_id=event.id, code="50k", name="50K", distance_km=50)
        db.add(race)
        db.flush()
        points = [
            ControlPoint(
                race_id=race.id,
                seq=i + 1,
                code=f"cp{i}",
                distance_km=km,
                elevation_gain_m=up,
                elevation_loss_m=down,
            )
            for i, (km, up, down) in enumerate(zip(KM, UP, DOWN, strict=True))
        ]
        db.add_all(points)
        db.flush()
        for n in range(runners):
            pace = rng.uniform(420, 600)
            elapsed = [round(pace * km + up * 1.2) for km, up in zip(KM, UP, strict=True)]
            result = Result(
                race_id=race.id,
                bib=str(n),
                surname=f"RUNNER{n}",
                position=n + 1,
                status=ResultStatus.FINISHED,
                finish_seconds=elapsed[-1],
            )
            db.add(result)
            db.flush()
            db.add_all(
                TimingPoint(result_id=result.id, control_point_id=cp.id, elapsed_seconds=e)
                for cp, e in zip(points, elapsed, strict=True)
            )
            if n == 0:
                claimed.append(result.id)
        db.flush()
        rebuild_segment_features(db.connection(), [race.id])
    return claimed


@pytest.fixture
def csrf(client: TestClient, db_session: Session) -> str:
    make_user(db_session)
    return login(client)


@pytest.fixture
def worker_factory(db_session: Session) -> sessionmaker[Session]:
    """Worker sessions inside the test's transaction, so they see (and undo) the same data."""
    return sessionmaker(bind=db_session.connection(), join_transaction_mode="create_savepoint")


def claim(client: TestClient, csrf: str, ids: list[int]) -> None:
    response = client.post(
        "/api/me/results", json={"result_ids": ids}, headers={"X-CSRF-Token": csrf}
    )
    assert response.status_code == 204, response.text


def test_claim_list_toggle_and_unclaim(client: TestClient, db_session: Session, csrf: str) -> None:
    ids = seed_races(db_session, races=2)
    claim(client, csrf, ids)
    claim(client, csrf, ids)  # idempotent

    items = client.get("/api/me/results").json()["items"]
    assert sorted(i["result_id"] for i in items) == sorted(ids)
    assert all(i["include_in_training"] for i in items)

    toggled = client.patch(
        f"/api/me/results/{ids[0]}",
        json={"include_in_training": False},
        headers={"X-CSRF-Token": csrf},
    )
    assert toggled.json()["include_in_training"] is False

    gone = client.delete(f"/api/me/results/{ids[1]}", headers={"X-CSRF-Token": csrf})
    assert gone.status_code == 204
    assert [i["result_id"] for i in client.get("/api/me/results").json()["items"]] == [ids[0]]


def test_results_carry_the_race_finisher_count(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    ids = seed_races(db_session, races=1, runners=6)
    mine = db_session.get(Result, ids[0])
    assert mine is not None
    other = db_session.scalars(select(Result).where(Result.race_id == mine.race_id)).all()
    other[-1].status = ResultStatus.DNF
    db_session.flush()
    claim(client, csrf, ids)

    [item] = client.get("/api/me/results").json()["items"]

    assert item["finishers"] == 5


def test_suggestions_match_the_name_on_my_claims(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    ids = seed_races(db_session, races=2, runners=4)
    mine, same_name = (db_session.get(Result, i) for i in ids)
    assert mine is not None and same_name is not None
    mine.surname, mine.name = "NÀCHER CASTELLET", "Víctor"
    # The same runner in another race, written without accents: suggested.
    same_name.surname, same_name.name = "NACHER CASTELLET", "victor"
    race_id = mine.race_id
    relatives = db_session.scalars(
        select(Result).where(Result.race_id == race_id, Result.id != mine.id)
    ).all()
    # A relative (other given name) and a hidden duplicate are not suggested.
    relatives[0].surname, relatives[0].name = "NACHER CASTELLET", "Olga"
    relatives[1].surname, relatives[1].name = "Nacher Castellet", "Victor"
    relatives[1].hidden = True
    db_session.flush()

    assert client.get("/api/me/results/suggestions").json()["items"] == []  # nothing claimed

    claim(client, csrf, [mine.id])
    suggested = client.get("/api/me/results/suggestions").json()["items"]
    assert [s["result_id"] for s in suggested] == [same_name.id]

    claim(client, csrf, [same_name.id])
    assert client.get("/api/me/results/suggestions").json()["items"] == []


def test_not_me_stops_a_suggestion_for_me_only(
    app: FastAPI, client: TestClient, db_session: Session, csrf: str
) -> None:
    ids = seed_races(db_session, races=3, runners=3)
    rows = [db_session.get(Result, i) for i in ids]
    for row in rows:
        assert row is not None
        row.surname, row.name = "GARCIA", "Victor"
    db_session.flush()
    claim(client, csrf, [ids[0]])
    assert {s["result_id"] for s in client.get("/api/me/results/suggestions").json()["items"]} == {
        ids[1],
        ids[2],
    }

    for _ in range(2):  # idempotent
        dismissed = client.post(
            f"/api/me/results/suggestions/{ids[1]}/dismiss", headers={"X-CSRF-Token": csrf}
        )
        assert dismissed.status_code == 204

    suggested = client.get("/api/me/results/suggestions").json()["items"]
    assert [s["result_id"] for s in suggested] == [ids[2]]
    # Still findable, and claimable after all.
    found = client.get("/api/results/search", params={"q": "garcia victor"}).json()["items"]
    assert ids[1] in {f["result_id"] for f in found}
    claim(client, csrf, [ids[1]])

    # Another runner with the same name still gets it suggested.
    make_user(db_session, "ben")
    with TestClient(app) as ben:
        ben_csrf = login(ben, "ben")
        claim(ben, ben_csrf, [ids[2]])
        ben_suggested = ben.get("/api/me/results/suggestions").json()["items"]
    assert {s["result_id"] for s in ben_suggested} == {ids[0], ids[1]}


def test_not_me_needs_a_visible_result_and_csrf(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    ids = seed_races(db_session, races=1)
    row = db_session.get(Result, ids[0])
    assert row is not None
    row.hidden = True
    db_session.flush()

    hidden = client.post(
        f"/api/me/results/suggestions/{ids[0]}/dismiss", headers={"X-CSRF-Token": csrf}
    )
    missing = client.post(
        "/api/me/results/suggestions/999999/dismiss", headers={"X-CSRF-Token": csrf}
    )
    no_csrf = client.post(f"/api/me/results/suggestions/{ids[0]}/dismiss")

    assert hidden.status_code == 404 and missing.status_code == 404
    assert no_csrf.status_code == 403


def test_unknown_or_hidden_results_cannot_be_claimed(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    ids = seed_races(db_session, races=1)
    db_session.get(Result, ids[0]).hidden = True  # type: ignore[union-attr]
    db_session.flush()

    response = client.post(
        "/api/me/results", json={"result_ids": [ids[0], 999_999]}, headers={"X-CSRF-Token": csrf}
    )

    assert response.status_code == 422


def test_claims_are_private(
    app: FastAPI, client: TestClient, db_session: Session, csrf: str
) -> None:
    ids = seed_races(db_session, races=1)
    claim(client, csrf, ids)
    make_user(db_session, "ben")
    with TestClient(app) as ben:
        ben_csrf = login(ben, "ben")

        assert ben.get("/api/me/results").json()["items"] == []
        patched = ben.patch(
            f"/api/me/results/{ids[0]}",
            json={"include_in_training": False},
            headers={"X-CSRF-Token": ben_csrf},
        )
        deleted = ben.delete(f"/api/me/results/{ids[0]}", headers={"X-CSRF-Token": ben_csrf})

    assert patched.status_code == 404 and deleted.status_code == 404


def test_training_needs_three_results(client: TestClient, db_session: Session, csrf: str) -> None:
    ids = seed_races(db_session, races=2)
    claim(client, csrf, ids)

    response = client.post("/api/me/models", headers={"X-CSRF-Token": csrf})

    assert response.status_code == 422
    assert "at least 3" in response.json()["detail"]


def test_one_training_at_a_time(client: TestClient, db_session: Session, csrf: str) -> None:
    claim(client, csrf, seed_races(db_session))

    first = client.post("/api/me/models", headers={"X-CSRF-Token": csrf})
    second = client.post("/api/me/models", headers={"X-CSRF-Token": csrf})

    assert first.status_code == 202
    assert second.status_code == 409
    assert second.json()["model_id"] == first.json()["model_id"]
    assert second.json()["type"].endswith("/training-in-flight")


def test_cancel_a_queued_training(client: TestClient, db_session: Session, csrf: str) -> None:
    claim(client, csrf, seed_races(db_session))
    model_id = client.post("/api/me/models", headers={"X-CSRF-Token": csrf}).json()["model_id"]

    response = client.delete(f"/api/me/models/{model_id}", headers={"X-CSRF-Token": csrf})

    assert response.status_code == 204
    assert client.get(f"/api/me/models/{model_id}").json()["status"] == "cancelled"


def test_models_are_private(
    app: FastAPI, client: TestClient, db_session: Session, csrf: str
) -> None:
    claim(client, csrf, seed_races(db_session))
    model_id = client.post("/api/me/models", headers={"X-CSRF-Token": csrf}).json()["model_id"]
    make_user(db_session, "ben")
    with TestClient(app) as ben:
        ben_csrf = login(ben, "ben")
        headers = {"X-CSRF-Token": ben_csrf}

        assert ben.get(f"/api/me/models/{model_id}").status_code == 404
        assert ben.post(f"/api/me/models/{model_id}/activate", headers=headers).status_code == 404
        assert ben.delete(f"/api/me/models/{model_id}", headers=headers).status_code == 404
        assert ben.get("/api/me/models").json()["items"] == []
    assert client.get(f"/api/me/models/{uuid.uuid4()}").status_code == 404


def test_prediction_without_a_model(client: TestClient, db_session: Session, csrf: str) -> None:
    seed_races(db_session, races=1)
    race_id = db_session.scalars(select(Race.id)).first()

    response = client.post(
        "/api/predictions", json={"race_id": race_id}, headers={"X-CSRF-Token": csrf}
    )

    assert response.status_code == 409
    assert response.json()["type"].endswith("/no-active-model")


def test_claim_train_predict(
    client: TestClient,
    db_session: Session,
    csrf: str,
    worker_factory: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(training, "PARAM_GRID", SMALL_GRID)
    claim(client, csrf, seed_races(db_session, races=5))
    model_id = client.post("/api/me/models", headers={"X-CSRF-Token": csrf}).json()["model_id"]
    assert client.get(f"/api/me/models/{model_id}").json()["status"] == "queued"

    assert run_one(worker_factory, n_jobs=1)
    assert not run_one(worker_factory, n_jobs=1)  # the queue is empty now

    model = client.get(f"/api/me/models/{model_id}").json()
    assert model["status"] == "succeeded", model
    assert model["is_active"] and model["is_usable"] and model["progress"] == 1.0
    assert model["metrics"]["n_train"] > 0 and "artifact" not in model
    race_id = db_session.scalars(select(Race.id)).first()
    prediction = client.post(
        "/api/predictions", json={"race_id": race_id}, headers={"X-CSRF-Token": csrf}
    ).json()
    assert prediction["model_id"] == model_id
    assert [s["to_km"] for s in prediction["segments"]] == KM[1:]
    assert prediction["total_seconds"] == sum(s["seconds"] for s in prediction["segments"])
    # A 50 km race at 7-10 min/km plus climbing: a sane prediction, not a perfect one.
    assert 5 * 3600 < prediction["total_seconds"] < 12 * 3600


def test_retraining_keeps_history_and_allows_rollback(
    client: TestClient,
    db_session: Session,
    csrf: str,
    worker_factory: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(training, "PARAM_GRID", SMALL_GRID)
    claim(client, csrf, seed_races(db_session))
    headers = {"X-CSRF-Token": csrf}
    first = client.post("/api/me/models", headers=headers).json()["model_id"]
    run_one(worker_factory, n_jobs=1)
    second = client.post("/api/me/models", headers=headers).json()["model_id"]
    run_one(worker_factory, n_jobs=1)

    active = [m["id"] for m in client.get("/api/me/models").json()["items"] if m["is_active"]]
    assert active == [second]
    assert client.delete(f"/api/me/models/{second}", headers=headers).status_code == 409

    rolled_back = client.post(f"/api/me/models/{first}/activate", headers=headers)

    assert rolled_back.json()["is_active"]
    assert client.get(f"/api/me/models/{second}").json()["is_active"] is False


def test_worker_records_failures(
    client: TestClient, db_session: Session, csrf: str, worker_factory: sessionmaker[Session]
) -> None:
    # Three results but too few legs between them to train on.
    ids = seed_races(db_session, races=3)
    for result_id in ids:
        db_session.execute(delete(TimingPoint).where(TimingPoint.result_id == result_id))
    db_session.flush()
    rebuild_segment_features(db_session.connection(), list(db_session.scalars(select(Race.id))))
    claim(client, csrf, ids)
    model_id = client.post("/api/me/models", headers={"X-CSRF-Token": csrf}).json()["model_id"]

    run_one(worker_factory, n_jobs=1)

    model = db_session.get(Model, uuid.UUID(model_id))
    db_session.refresh(model)
    assert model is not None and model.status is ModelStatus.FAILED
    assert model.error is not None and "Not enough race legs" in model.error


def test_models_from_older_libraries_read_as_stale(
    client: TestClient, db_session: Session, csrf: str
) -> None:
    user_id = client.get("/api/auth/me").json()["id"]
    db_session.add(
        Model(
            user_id=user_id,
            status=ModelStatus.SUCCEEDED,
            is_active=True,
            algorithm="gbr",
            feature_schema_version=1,
            training_set=[],
            library_versions={"sklearn": "1.6.1", "skops": "0.16.0"},
            metrics={"holdout_mae_seconds": 600.0, "n_train": 10},
        )
    )
    db_session.flush()

    model = client.get("/api/me/models").json()["items"][0]

    assert model["status"] == "stale" and model["is_usable"] is False
    assert model["metrics"]["holdout_mae_seconds"] == 600.0
