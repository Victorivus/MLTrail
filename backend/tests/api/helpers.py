from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from mltrail.core.passwords import hash_password
from mltrail.db.models import User, UserRole

PASSWORD = "correct horse battery"


def make_user(
    db: Session, username: str = "ana", *, role: UserRole = UserRole.USER, password: str = PASSWORD
) -> User:
    user = User(
        username=username,
        email=f"{username}@example.com",
        password_hash=hash_password(password),
        role=role,
    )
    db.add(user)
    db.flush()
    return user


def login(client: TestClient, username: str = "ana", password: str = PASSWORD) -> str:
    """Log in and return the CSRF token to send on unsafe requests."""
    response = client.post("/api/auth/login", json={"username": username, "password": password})
    assert response.status_code == 204, response.text
    me = client.get("/api/auth/me")
    assert me.status_code == 200
    token: str = me.json()["csrf_token"]
    return token
