import pytest
from pydantic import ValidationError

from mltrail.core.settings import Settings
from mltrail.db.engine import make_engine
from tests.conftest import make_settings


def test_database_url_is_required(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("MLTRAIL_DATABASE_URL", raising=False)

    with pytest.raises(ValidationError):
        Settings()


def test_settings_reject_non_postgres_urls() -> None:
    with pytest.raises(ValidationError):
        make_settings("sqlite:///events.db")


def test_bare_postgres_url_uses_psycopg3() -> None:
    engine = make_engine(make_settings("postgresql://u:p@localhost/db"))

    assert engine.url.drivername == "postgresql+psycopg"
