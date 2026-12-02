from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import Engine, delete, select
from sqlalchemy.orm import Session

from mltrail.cli import main
from mltrail.db.models import User, UserRole, UserSession
from tests.conftest import TEST_SECRET


@pytest.fixture
def cli_env(monkeypatch: pytest.MonkeyPatch, database_url: str, engine: Engine) -> None:
    monkeypatch.setenv("MLTRAIL_DATABASE_URL", database_url)
    monkeypatch.setenv("MLTRAIL_SESSION_SECRET", TEST_SECRET)
    monkeypatch.setenv("MLTRAIL_NEW_PASSWORD", "an operator passphrase")


@pytest.fixture
def cleanup(engine: Engine) -> object:
    # The CLI commits for real, outside the per-test transaction.
    yield
    with Session(engine) as db, db.begin():
        db.execute(delete(User).where(User.username == "operator"))


@pytest.mark.usefixtures("cli_env", "cleanup")
def test_create_admin(engine: Engine) -> None:
    main(["create-user", "operator", "ops@example.com", "--admin"])

    with Session(engine) as db:
        user = db.scalars(select(User).where(User.username == "operator")).one()
    assert user.role is UserRole.ADMIN
    assert user.password_hash.startswith("$argon2id$")


@pytest.mark.usefixtures("cli_env", "cleanup")
def test_weak_passwords_are_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MLTRAIL_NEW_PASSWORD", "short")

    with pytest.raises(SystemExit, match="at least 12"):
        main(["create-user", "operator", "ops@example.com"])


@pytest.mark.usefixtures("cli_env", "cleanup")
def test_set_password_changes_hash_and_signs_out(
    engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    main(["create-user", "operator", "ops@example.com"])
    with Session(engine) as db, db.begin():
        user = db.scalars(select(User).where(User.username == "operator")).one()
        old_hash = user.password_hash
        db.add(
            UserSession(
                id_hash=b"a-live-session",
                user_id=user.id,
                expires_at=datetime.now(UTC) + timedelta(days=1),
                idle_timeout_seconds=3600,
            )
        )

    monkeypatch.setenv("MLTRAIL_NEW_PASSWORD", "a reset operator passphrase")
    main(["set-password", "operator"])

    with Session(engine) as db:
        user = db.scalars(select(User).where(User.username == "operator")).one()
        sessions = db.scalars(select(UserSession).where(UserSession.user_id == user.id)).all()
    assert user.password_hash != old_hash
    assert user.password_hash.startswith("$argon2id$")
    assert sessions == []  # a reset signs the user out everywhere


@pytest.mark.usefixtures("cli_env")
def test_set_password_unknown_user_is_refused() -> None:
    with pytest.raises(SystemExit, match="No user 'ghost'"):
        main(["set-password", "ghost"])
