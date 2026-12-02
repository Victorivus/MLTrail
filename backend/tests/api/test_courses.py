import uuid

import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from mltrail.db.models import Course
from mltrail.domain.dem import Grid
from mltrail.jobs.worker import run_dem_one
from tests.api.helpers import login, make_user
from tests.domain.gpx_docs import gpx, hill_track

TILE = "N45E006"


class FakeTiles:
    """Terrain tiles without a network: a flat 1,234 m plateau over the test course."""

    def __init__(self, cached: bool = True, covered: bool = True) -> None:
        self.cached = cached
        self.covered = covered

    def is_cached(self, name: str) -> bool:
        return self.cached

    def get_tile(self, name: str) -> Grid | None:
        if not self.covered or name != TILE:
            return None
        grid: Grid = np.full((5, 5), 1234, dtype=np.int16)
        return grid


@pytest.fixture
def csrf(app: FastAPI, client: TestClient, db_session: Session) -> str:
    app.state.tiles = FakeTiles()
    make_user(db_session)
    return login(client)


def upload(client: TestClient, csrf: str, body: str | bytes, name: str = "hill.gpx") -> object:
    return client.post(
        "/api/courses",
        files={"file": (name, body, "application/gpx+xml")},
        headers={"X-CSRF-Token": csrf},
    )


def test_upload_returns_a_course_with_both_profiles(client: TestClient, csrf: str) -> None:
    response = upload(client, csrf, gpx(hill_track(), waypoints=[(45.009, 6.0, "Summit")]))

    assert response.status_code == 201, response.text  # type: ignore[attr-defined]
    course = response.json()  # type: ignore[attr-defined]
    assert course["name"] == "hill" and course["dem_status"] == "ready"
    assert course["elevation_source"] == "dem" and course["dem_coverage"] == 1.0
    assert 1.9 < course["distance_km"] < 2.1
    assert course["waypoints"][0]["name"] == "Summit"
    profile = course["profile"]
    assert len(profile["dist_km"]) == len(profile["ele_dem"]) == len(profile["lat"])
    assert set(profile["ele_dem"]) == {1234.0}  # the flat terrain model
    # The GPX climbs 500 m and drops 400 m; the flat DEM has no relief.
    assert profile["totals"]["gpx"]["gain_m"] == pytest.approx(500, abs=5)
    assert profile["totals"]["dem"] == {"gain_m": 0, "loss_m": 0}


def test_reuploading_returns_the_same_course(client: TestClient, csrf: str) -> None:
    body = gpx(hill_track())
    first = upload(client, csrf, body).json()  # type: ignore[attr-defined]

    again = upload(client, csrf, body, name="renamed.gpx")

    assert again.status_code == 200  # type: ignore[attr-defined]
    assert again.json()["id"] == first["id"]  # type: ignore[attr-defined]


@pytest.mark.parametrize(
    ("name", "body", "status"),
    [
        ("notes.txt", "hello", 415),
        ("bad.gpx", "<gpx><trk>", 422),
        (
            "bomb.gpx",
            '<?xml version="1.0"?><!DOCTYPE gpx [<!ENTITY a "aaaaaaaaaa">'
            '<!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><gpx>&b;</gpx>',
            422,
        ),
    ],
)
def test_bad_uploads(client: TestClient, csrf: str, name: str, body: str, status: int) -> None:
    assert upload(client, csrf, body, name=name).status_code == status  # type: ignore[attr-defined]


def test_oversized_uploads_are_refused(client: TestClient, csrf: str) -> None:
    response = upload(client, csrf, b"<gpx>" + b" " * (10 * 1024 * 1024) + b"</gpx>")

    assert response.status_code == 413  # type: ignore[attr-defined]


def test_dem_waits_for_the_worker_when_tiles_are_not_cached(
    app: FastAPI, client: TestClient, csrf: str, db_session: Session
) -> None:
    app.state.tiles = FakeTiles(cached=False)
    course = upload(client, csrf, gpx(hill_track())).json()  # type: ignore[attr-defined]
    assert course["dem_status"] == "pending"
    assert course["elevation_source"] == "gpx"  # usable meanwhile

    factory = sessionmaker(bind=db_session.connection(), join_transaction_mode="create_savepoint")
    assert run_dem_one(factory, FakeTiles())
    assert not run_dem_one(factory, FakeTiles())

    after = client.get(f"/api/courses/{course['id']}").json()
    assert after["dem_status"] == "ready" and after["elevation_source"] == "dem"


def test_poor_dem_coverage_falls_back_to_gpx(app: FastAPI, client: TestClient, csrf: str) -> None:
    app.state.tiles = FakeTiles(covered=False)

    course = upload(client, csrf, gpx(hill_track())).json()  # type: ignore[attr-defined]

    assert course["dem_status"] == "unavailable" and course["elevation_source"] == "gpx"


def test_save_splits_and_settings(client: TestClient, csrf: str) -> None:
    course = upload(client, csrf, gpx(hill_track())).json()  # type: ignore[attr-defined]

    response = client.patch(
        f"/api/courses/{course['id']}",
        json={"name": "Hill reps", "boundaries_km": [1.5, 0.5, 1.0, 1.0], "smoothing_m": 5},
        headers={"X-CSRF-Token": csrf},
    )

    body = response.json()
    assert body["name"] == "Hill reps" and body["boundaries_km"] == [0.5, 1.0, 1.5]
    assert body["smoothing_m"] == 5


@pytest.mark.parametrize("boundaries", [[0], [-1], [99]])
def test_splits_must_lie_on_the_course(
    client: TestClient, csrf: str, boundaries: list[float]
) -> None:
    course = upload(client, csrf, gpx(hill_track())).json()  # type: ignore[attr-defined]

    response = client.patch(
        f"/api/courses/{course['id']}",
        json={"boundaries_km": boundaries},
        headers={"X-CSRF-Token": csrf},
    )

    assert response.status_code == 422


def test_non_finite_splits_are_refused(client: TestClient, csrf: str) -> None:
    course = upload(client, csrf, gpx(hill_track())).json()  # type: ignore[attr-defined]

    # NaN isn't valid JSON, but Python's parser accepts it: send it as a sloppy client would.
    response = client.patch(
        f"/api/courses/{course['id']}",
        content='{"boundaries_km": [NaN]}',
        headers={"X-CSRF-Token": csrf, "content-type": "application/json"},
    )

    assert response.status_code == 422


def test_courses_are_private(
    app: FastAPI, client: TestClient, csrf: str, db_session: Session
) -> None:
    course_id = upload(client, csrf, gpx(hill_track())).json()["id"]  # type: ignore[attr-defined]
    make_user(db_session, "ben")
    with TestClient(app) as ben:
        headers = {"X-CSRF-Token": login(ben, "ben")}

        assert ben.get(f"/api/courses/{course_id}").status_code == 404
        assert (
            ben.patch(f"/api/courses/{course_id}", json={"name": "x"}, headers=headers).status_code
            == 404
        )
        assert ben.delete(f"/api/courses/{course_id}", headers=headers).status_code == 404
        assert ben.get("/api/courses").json()["items"] == []
        prediction = ben.post("/api/predictions", json={"course_id": course_id}, headers=headers)
        assert prediction.status_code == 404


def test_list_and_delete(client: TestClient, csrf: str, db_session: Session) -> None:
    course_id = upload(client, csrf, gpx(hill_track())).json()["id"]  # type: ignore[attr-defined]
    assert [c["id"] for c in client.get("/api/courses").json()["items"]] == [course_id]

    assert (
        client.delete(f"/api/courses/{course_id}", headers={"X-CSRF-Token": csrf}).status_code
        == 204
    )

    assert db_session.get(Course, uuid.UUID(course_id)) is None


def test_prediction_needs_exactly_one_target(client: TestClient, csrf: str) -> None:
    for body in ({}, {"race_id": 1, "course_id": str(uuid.uuid4())}):
        response = client.post("/api/predictions", json=body, headers={"X-CSRF-Token": csrf})
        assert response.status_code == 422
