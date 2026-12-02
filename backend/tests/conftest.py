import os
from collections.abc import Iterator

import pytest
from alembic import command
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from mltrail.api.app import create_app
from mltrail.api.deps import get_session
from mltrail.core.settings import Environment, Settings
from mltrail.db.engine import make_engine
from mltrail.db.session import alembic_config

# Nothing listens on port 1, so connections fail fast.
UNREACHABLE_DB = "postgresql://mltrail:mltrail@127.0.0.1:1/mltrail"


TEST_SECRET = "test-secret-" + "x" * 32


def make_settings(database_url: str, **overrides: object) -> Settings:
    values: dict[str, object] = {
        "environment": Environment.TEST,
        "database_url": database_url,
        "session_secret": TEST_SECRET,
        # The test client speaks plain http, which never carries Secure cookies.
        "cookie_secure": False,
    }
    return Settings(**(values | overrides))  # type: ignore[arg-type]


@pytest.fixture(scope="session")
def database_url() -> str:
    url = os.environ.get("MLTRAIL_TEST_DATABASE_URL")
    if not url:
        pytest.skip("MLTRAIL_TEST_DATABASE_URL is not set (run `make test`, see README)")
    return url


@pytest.fixture(scope="session")
def engine(database_url: str) -> Iterator[Engine]:
    """The test database, rebuilt from the migrations once per test run."""
    engine = make_engine(make_settings(database_url))
    with engine.begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE"))
        conn.execute(text("CREATE SCHEMA public"))
        config = alembic_config()
        config.attributes["connection"] = conn
        command.upgrade(config, "head")
    yield engine
    engine.dispose()


@pytest.fixture
def db_session(engine: Engine) -> Iterator[Session]:
    """A session whose work is rolled back after the test, commits included."""
    with engine.connect() as conn:
        outer = conn.begin()
        session = Session(
            bind=conn, join_transaction_mode="create_savepoint", expire_on_commit=False
        )
        try:
            yield session
        finally:
            session.close()
            outer.rollback()


@pytest.fixture
def app(database_url: str, engine: Engine, db_session: Session) -> FastAPI:
    app = create_app(make_settings(database_url))

    def session_override() -> Iterator[Session]:
        try:
            yield db_session
            db_session.commit()
        except BaseException:
            db_session.rollback()
            raise

    app.dependency_overrides[get_session] = session_override
    return app


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app) as c:
        yield c


@pytest.fixture
def offline_client() -> Iterator[TestClient]:
    """A client whose database is unreachable, for tests that must not need Postgres."""
    with TestClient(create_app(make_settings(UNREACHABLE_DB)), raise_server_exceptions=False) as c:
        yield c
