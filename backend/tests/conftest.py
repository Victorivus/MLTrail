import os
from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from mltrail.api.app import create_app
from mltrail.core.settings import Environment, Settings

# Nothing listens on port 1, so connections fail fast.
UNREACHABLE_DB = "postgresql://mltrail:mltrail@127.0.0.1:1/mltrail"


def make_settings(database_url: str) -> Settings:
    return Settings(environment=Environment.TEST, database_url=database_url)


@pytest.fixture
def database_url() -> str:
    url = os.environ.get("MLTRAIL_TEST_DATABASE_URL")
    if not url:
        pytest.skip("MLTRAIL_TEST_DATABASE_URL is not set (run `make db` and see README)")
    return url


@pytest.fixture
def app(database_url: str) -> FastAPI:
    return create_app(make_settings(database_url))


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app) as c:
        yield c


@pytest.fixture
def offline_client() -> Iterator[TestClient]:
    """A client whose database is unreachable, for tests that must not need Postgres."""
    with TestClient(create_app(make_settings(UNREACHABLE_DB)), raise_server_exceptions=False) as c:
        yield c
