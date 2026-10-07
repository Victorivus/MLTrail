from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from mltrail.db.models import AuditLog, Invite, User, UserRole
from tests.api.helpers import login, make_user

NEW_PASSWORD = "a brand new passphrase"


def invite(client: TestClient, csrf: str, email: str = "carla@example.com") -> str:
    response = client.post(
        "/api/admin/invites", json={"email": email}, headers={"X-CSRF-Token": csrf}
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["path"] == f"/invite/{body['token']}"
    token: str = body["token"]
    return token


@pytest.fixture
def admin_csrf(client: TestClient, db_session: Session) -> str:
    make_user(db_session, "root", role=UserRole.ADMIN)
    return login(client, "root")


def test_invite_creates_an_account_and_logs_in(
    app: FastAPI, admin_csrf: str, client: TestClient, db_session: Session
) -> None:
    token = invite(client, admin_csrf)

    with TestClient(app) as newcomer:
        response = newcomer.post(
            f"/api/invites/{token}/accept", json={"username": "carla", "password": NEW_PASSWORD}
        )

        assert response.status_code == 204
        me = newcomer.get("/api/auth/me").json()
    assert me["username"] == "carla" and me["email"] == "carla@example.com"
    assert me["role"] == "user"


def test_invites_are_single_use(app: FastAPI, admin_csrf: str, client: TestClient) -> None:
    token = invite(client, admin_csrf)
    with TestClient(app) as newcomer:
        first = {"username": "carla", "password": NEW_PASSWORD}
        assert newcomer.post(f"/api/invites/{token}/accept", json=first).status_code == 204

        second = {"username": "mallory", "password": NEW_PASSWORD}
        response = newcomer.post(f"/api/invites/{token}/accept", json=second)

    assert response.status_code == 404


def test_expired_invites_are_refused(
    app: FastAPI, admin_csrf: str, client: TestClient, db_session: Session
) -> None:
    token = invite(client, admin_csrf)
    db_session.execute(update(Invite).values(expires_at=datetime.now(UTC) - timedelta(minutes=1)))

    with TestClient(app) as newcomer:
        response = newcomer.post(
            f"/api/invites/{token}/accept", json={"username": "carla", "password": NEW_PASSWORD}
        )

    assert response.status_code == 404


def test_taken_username(app: FastAPI, admin_csrf: str, client: TestClient) -> None:
    token = invite(client, admin_csrf)

    with TestClient(app) as newcomer:
        response = newcomer.post(
            f"/api/invites/{token}/accept", json={"username": "ROOT", "password": NEW_PASSWORD}
        )

    assert response.status_code == 409


def test_invite_tokens_are_not_stored(
    admin_csrf: str, client: TestClient, db_session: Session
) -> None:
    token = invite(client, admin_csrf)

    stored = db_session.scalars(select(Invite.token_hash)).one()

    assert token.encode() not in stored


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", "/api/admin/users", None),
        ("PATCH", "/api/admin/users/1", {"role": "admin"}),
        ("POST", "/api/admin/invites", {"email": "x@example.com"}),
    ],
)
def test_admin_endpoints_are_hidden_from_users(
    client: TestClient, db_session: Session, method: str, path: str, body: object
) -> None:
    make_user(db_session)
    csrf = login(client)

    response = client.request(method, path, json=body, headers={"X-CSRF-Token": csrf})

    assert response.status_code == 404


def test_role_change_revokes_sessions_and_is_audited(
    app: FastAPI, admin_csrf: str, client: TestClient, db_session: Session
) -> None:
    ben = make_user(db_session, "ben")
    with TestClient(app) as bens_browser:
        login(bens_browser, "ben")

        response = client.patch(
            f"/api/admin/users/{ben.id}",
            json={"role": "admin"},
            headers={"X-CSRF-Token": admin_csrf},
        )

        assert response.status_code == 200 and response.json()["role"] == "admin"
        assert bens_browser.get("/api/auth/me").status_code == 401
    entry = db_session.scalars(select(AuditLog).where(AuditLog.action == "admin.user.update")).one()
    assert entry.details is not None
    assert entry.details["before"]["role"] == "user" and entry.details["after"]["role"] == "admin"


def test_admins_cannot_lock_themselves_out(
    admin_csrf: str, client: TestClient, db_session: Session
) -> None:
    root = db_session.scalars(select(User).where(User.username == "root")).one()

    response = client.patch(
        f"/api/admin/users/{root.id}",
        json={"is_active": False},
        headers={"X-CSRF-Token": admin_csrf},
    )

    assert response.status_code == 409


def test_user_list(admin_csrf: str, client: TestClient, db_session: Session) -> None:
    make_user(db_session, "ben")

    users = client.get("/api/admin/users").json()["items"]

    assert [u["username"] for u in users] == ["ben", "root"]
    assert "password_hash" not in users[0]


def test_list_and_revoke_invites(
    app: FastAPI, admin_csrf: str, client: TestClient, db_session: Session
) -> None:
    token = invite(client, admin_csrf)
    listed = client.get("/api/admin/invites").json()["items"]
    assert [i["email"] for i in listed] == ["carla@example.com"]
    assert token not in str(listed)

    response = client.delete(
        f"/api/admin/invites/{listed[0]['id']}", headers={"X-CSRF-Token": admin_csrf}
    )

    assert response.status_code == 204
    with TestClient(app) as newcomer:
        accepted = newcomer.post(
            f"/api/invites/{token}/accept", json={"username": "carla", "password": NEW_PASSWORD}
        )
    assert accepted.status_code == 404
