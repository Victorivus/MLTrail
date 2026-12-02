from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, delete, select
from sqlalchemy.orm import Session

from mltrail import cli
from mltrail.db.models import Event, IngestionKind, IngestionRun, RunStatus
from mltrail.ingestion.livetrail import LiveTrailClient
from tests.conftest import TEST_SECRET
from tests.ingestion.fake_livetrail import make_client, standard_site


@pytest.fixture
def cli_env(monkeypatch: pytest.MonkeyPatch, database_url: str, engine: Engine) -> Iterator[None]:
    monkeypatch.setenv("MLTRAIL_DATABASE_URL", database_url)
    monkeypatch.setenv("MLTRAIL_SESSION_SECRET", TEST_SECRET)

    def recorded(*_: object, **__: object) -> LiveTrailClient:
        return make_client(standard_site())

    # --inline must never reach the real LiveTrail from the tests.
    monkeypatch.setattr(cli, "client_from_settings", recorded)
    yield
    # The CLI commits for real, outside the per-test transaction.
    with Session(engine) as db, db.begin():
        db.execute(delete(IngestionRun))
        db.execute(delete(Event).where(Event.code == "transgrancanaria"))


@pytest.mark.usefixtures("cli_env")
def test_import_race_queues_a_run(engine: Engine, capsys: pytest.CaptureFixture[str]) -> None:
    cli.main(["import-race", "transgrancanaria", "2023", "classic"])
    cli.main(["import-race", "transgrancanaria", "2023", "classic"])

    with Session(engine) as db:
        run = db.scalars(select(IngestionRun)).one()
    assert run.kind is IngestionKind.IMPORT_RACE and run.status is RunStatus.QUEUED
    assert run.params == {"event_code": "transgrancanaria", "year": 2023, "race_code": "classic"}
    out = capsys.readouterr().out
    assert f"Queued run {run.id}" in out and "already queued" in out


@pytest.mark.usefixtures("cli_env")
def test_import_race_inline(engine: Engine, capsys: pytest.CaptureFixture[str]) -> None:
    cli.main(["import-race", "transgrancanaria", "2023", "classic", "--inline"])

    with Session(engine) as db:
        run = db.scalars(
            select(IngestionRun).where(IngestionRun.kind == IngestionKind.IMPORT_RACE)
        ).one()
    assert run.status is RunStatus.SUCCEEDED
    assert "succeeded. Imported 5 results" in capsys.readouterr().out


@pytest.mark.usefixtures("cli_env")
def test_invalid_codes_are_refused() -> None:
    with pytest.raises(SystemExit, match="event_code"):
        cli.main(["import-race", "../etc", "2023", "classic"])


@pytest.mark.usefixtures("cli_env")
def test_sync_and_backfill_are_queued(engine: Engine) -> None:
    cli.main(["sync-catalog", "--no-probe"])
    cli.main(["backfill", "42"])

    with Session(engine) as db:
        queued = {(r.kind, tuple(r.params.items())) for r in db.scalars(select(IngestionRun))}
    assert queued == {
        (IngestionKind.SYNC_CATALOG, (("probe_current_year", False),)),
        (IngestionKind.BACKFILL_CATEGORIES, (("race_id", 42),)),
    }
