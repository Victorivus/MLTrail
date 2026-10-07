from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pwdlib.hashers.bcrypt import BcryptHasher
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from mltrail.db.models import AuditLog, User, UserSession
from tests.api.helpers import PASSWORD, login, make_user


def test_login_sets_an_httponly_session_cookie(client: TestClient, db_session: Session) -> None:
    user = make_user(db_session)

    response = client.post("/api/auth/login", json={"username": "ana", "password": PASSWORD})

    assert response.status_code == 204
    cookie = response.headers["set-cookie"]
    assert "mltrail_session=" in cookie
    assert "HttpOnly" in cookie and "SameSite=lax" in cookie and "Path=/" in cookie
    assert "expires" not in cookie.lower()  # a browser-session cookie without "remember me"
    me = client.get("/api/auth/me").json()
    assert me["username"] == "ana" and me["role"] == "user" and len(me["csrf_token"]) == 64
    db_session.refresh(user)
    assert user.last_login_at is not None


def test_remember_me_makes_a_persistent_cookie(client: TestClient, db_session: Session) -> None:
    make_user(db_session)

    response = client.post(
        "/api/auth/login", json={"username": "ana", "password": PASSWORD, "remember_me": True}
    )

    assert "expires=" in response.headers["set-cookie"].lower()


def test_username_is_case_insensitive(client: TestClient, db_session: Session) -> None:
    make_user(db_session)

    response = client.post("/api/auth/login", json={"username": "ANA", "password": PASSWORD})

    assert response.status_code == 204


@pytest.mark.parametrize("username", ["ana", "nobody"])
def test_failures_look_the_same(client: TestClient, db_session: Session, username: str) -> None:
    make_user(db_session)

    response = client.post("/api/auth/login", json={"username": username, "password": "wrong"})

    assert response.status_code == 401
    assert response.json()["detail"] == "Wrong username or password."
    assert "set-cookie" not in response.headers


def test_failures_are_audited(client: TestClient, db_session: Session) -> None:
    client.post("/api/auth/login", json={"username": "Nobody", "password": "wrong"})

    entry = db_session.scalars(select(AuditLog).where(AuditLog.action == "login.failure")).one()
    assert entry.details == {"username": "nobody"}
    assert "wrong" not in str(entry.details)


def test_repeated_failures_are_rate_limited(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    for _ in range(5):
        client.post("/api/auth/login", json={"username": "ana", "password": "wrong"})

    # Even the right password is refused until the window passes.
    response = client.post("/api/auth/login", json={"username": "ana", "password": PASSWORD})

    assert response.status_code == 429
    assert 0 < int(response.headers["Retry-After"]) <= 15 * 60
    assert "set-cookie" not in response.headers


def test_rate_limit_is_per_username(client: TestClient, db_session: Session) -> None:
    make_user(db_session, "ben")
    for _ in range(5):
        client.post("/api/auth/login", json={"username": "ana", "password": "wrong"})

    response = client.post("/api/auth/login", json={"username": "ben", "password": PASSWORD})

    assert response.status_code == 204


def test_legacy_bcrypt_hash_is_upgraded(client: TestClient, db_session: Session) -> None:
    user = make_user(db_session)
    user.password_hash = BcryptHasher().hash(PASSWORD)
    db_session.flush()

    login(client)

    db_session.refresh(user)
    assert user.password_hash.startswith("$argon2id$")


def test_inactive_users_cannot_log_in(client: TestClient, db_session: Session) -> None:
    make_user(db_session).is_active = False
    db_session.flush()

    response = client.post("/api/auth/login", json={"username": "ana", "password": PASSWORD})

    assert response.status_code == 401


def test_me_requires_a_session(client: TestClient) -> None:
    response = client.get("/api/auth/me")

    assert response.status_code == 401
    assert response.headers["content-type"] == "application/problem+json"


def test_logout_ends_the_session(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client)

    response = client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf})

    assert response.status_code == 204
    assert 'mltrail_session=""' in response.headers["set-cookie"]
    assert db_session.scalar(select(func.count()).select_from(UserSession)) == 0
    assert client.get("/api/auth/me").status_code == 401


def test_a_stolen_cookie_is_useless_after_logout(app: FastAPI, db_session: Session) -> None:
    make_user(db_session)
    with TestClient(app) as victim:
        csrf = login(victim)
        stolen = dict(victim.cookies)
        victim.post("/api/auth/logout", headers={"X-CSRF-Token": csrf})

    with TestClient(app, cookies=stolen) as attacker:
        assert attacker.get("/api/auth/me").status_code == 401


@pytest.mark.parametrize("header", [None, "0" * 64])
def test_unsafe_requests_need_the_csrf_token(
    client: TestClient, db_session: Session, header: str | None
) -> None:
    make_user(db_session)
    login(client)

    headers = {"X-CSRF-Token": header} if header else {}
    response = client.post("/api/auth/logout", headers=headers)

    assert response.status_code == 403
    assert client.get("/api/auth/me").status_code == 200


def test_cross_origin_requests_are_refused(client: TestClient, db_session: Session) -> None:
    make_user(db_session)

    response = client.post(
        "/api/auth/login",
        json={"username": "ana", "password": PASSWORD},
        headers={"Origin": "https://evil.example"},
    )

    assert response.status_code == 403


def test_same_origin_requests_are_allowed(client: TestClient, db_session: Session) -> None:
    make_user(db_session)

    response = client.post(
        "/api/auth/login",
        json={"username": "ana", "password": PASSWORD},
        headers={"Origin": "http://testserver"},
    )

    assert response.status_code == 204


def test_session_cookie_is_host_prefixed_when_secure(database_url: str) -> None:
    from tests.conftest import make_settings

    assert make_settings(database_url, cookie_secure=True).session_cookie == "__Host-session"


@pytest.mark.parametrize(
    "change",
    [
        {"expires_at": datetime.now(UTC) - timedelta(seconds=1)},
        {"last_seen_at": datetime.now(UTC) - timedelta(hours=13)},
    ],
    ids=["absolute", "idle"],
)
def test_expired_sessions_are_rejected_and_deleted(
    client: TestClient, db_session: Session, change: dict[str, datetime]
) -> None:
    make_user(db_session)
    login(client)
    db_session.execute(update(UserSession).values(**change))

    assert client.get("/api/auth/me").status_code == 401
    assert db_session.scalar(select(func.count()).select_from(UserSession)) == 0


def test_deactivation_ends_sessions(client: TestClient, db_session: Session) -> None:
    user = make_user(db_session)
    login(client)
    user.is_active = False
    db_session.flush()

    assert client.get("/api/auth/me").status_code == 401


def test_session_tokens_are_not_stored(client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    login(client)
    token = client.cookies["mltrail_session"]

    stored = db_session.scalars(select(UserSession.id_hash)).one()

    assert token.encode() not in stored and len(stored) == 32


def test_password_change(app: FastAPI, client: TestClient, db_session: Session) -> None:
    user = make_user(db_session)
    csrf = login(client)
    with TestClient(app) as other_device:
        login(other_device)

        response = client.post(
            "/api/auth/password",
            json={"current_password": PASSWORD, "new_password": "a much better passphrase"},
            headers={"X-CSRF-Token": csrf},
        )

        assert response.status_code == 204
        assert client.get("/api/auth/me").status_code == 200
        assert other_device.get("/api/auth/me").status_code == 401
    db_session.refresh(user)
    assert db_session.scalars(select(User.password_hash)).one() != PASSWORD


def test_password_change_needs_the_current_password(
    client: TestClient, db_session: Session
) -> None:
    make_user(db_session)
    csrf = login(client)

    response = client.post(
        "/api/auth/password",
        json={"current_password": "nope", "new_password": "a much better passphrase"},
        headers={"X-CSRF-Token": csrf},
    )

    assert response.status_code == 400


@pytest.mark.parametrize("new_password", ["short", "x" * 129, "123456789012345"])
def test_password_policy(client: TestClient, db_session: Session, new_password: str) -> None:
    make_user(db_session)
    csrf = login(client)

    response = client.post(
        "/api/auth/password",
        json={"current_password": PASSWORD, "new_password": new_password},
        headers={"X-CSRF-Token": csrf},
    )

    assert response.status_code == 422
    assert response.json()["errors"][0]["loc"] == ["body", "new_password"]


def test_sessions_list_and_revoke(app: FastAPI, client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client)
    with TestClient(app) as phone:
        login(phone)

        sessions = client.get("/api/auth/sessions").json()["items"]
        assert [s["current"] for s in sessions].count(True) == 1
        other = next(s for s in sessions if not s["current"])

        response = client.delete(
            f"/api/auth/sessions/{other['id']}", headers={"X-CSRF-Token": csrf}
        )

        assert response.status_code == 204
        assert phone.get("/api/auth/me").status_code == 401


def test_log_out_other_devices(app: FastAPI, client: TestClient, db_session: Session) -> None:
    make_user(db_session)
    csrf = login(client)
    with TestClient(app) as phone:
        login(phone)

        response = client.delete(
            "/api/auth/sessions", params={"others": "true"}, headers={"X-CSRF-Token": csrf}
        )

        assert response.status_code == 204
        assert phone.get("/api/auth/me").status_code == 401
        assert client.get("/api/auth/me").status_code == 200


def test_cannot_revoke_someone_elses_session(
    app: FastAPI, client: TestClient, db_session: Session
) -> None:
    make_user(db_session, "ana")
    make_user(db_session, "ben")
    csrf = login(client, "ana")
    with TestClient(app) as ben:
        login(ben, "ben")
        bens_session = ben.get("/api/auth/sessions").json()["items"][0]["id"]

        response = client.delete(
            f"/api/auth/sessions/{bens_session}", headers={"X-CSRF-Token": csrf}
        )

        assert response.status_code == 404
        assert ben.get("/api/auth/me").status_code == 200
