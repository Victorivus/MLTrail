import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from mltrail.db.models import Event, IngestionKind, IngestionRun, Race, Result, ResultStatus
from mltrail.ingestion import runs
from mltrail.ingestion.backfill import (
    backfill_race,
    category_from_identity,
    failure_threshold,
    sex_from_identity,
)
from mltrail.ingestion.context import Cancelled, Interrupted
from mltrail.ingestion.livetrail import Identity
from mltrail.ingestion.races import import_race
from tests.ingestion.conftest import context_for, running_run
from tests.ingestion.fake_livetrail import FakeLiveTrail, make_client, standard_site

COUREUR = "/histo/transgrancanaria_2023/coureur.php?rech={}"


def card(sx: str, descat: str) -> bytes:
    identity = f'<identite sx="{sx}" descat="{descat}" cat="" />'
    return f'<?xml version="1.0"?><d><fiche>{identity}</fiche></d>'.encode()


def imported_race(db: Session, site: FakeLiveTrail) -> int:
    race_id = import_race(db, make_client(site), "transgrancanaria", 2023, "classic").race_id
    db.flush()
    return race_id


def categories(db: Session, race_id: int) -> dict[str, tuple[str | None, str | None]]:
    db.expire_all()
    rows = db.execute(
        select(Result.bib, Result.sex, Result.category).where(Result.race_id == race_id)
    )
    return {bib: (sex, category) for bib, sex, category in rows}


@pytest.mark.parametrize(
    ("identity", "sex", "category"),
    [
        (Identity("F", "0-34", ""), "Female", "0-34 F"),
        (Identity("h", "35-39", ""), "Male", "35-39 H"),
        (Identity("M", "", ""), "Male", None),
        (Identity("", "0-34", ""), None, "0-34"),
        (Identity("Z", "  ", ""), None, None),
    ],
)
def test_identity_cards_give_sex_and_category(
    identity: Identity, sex: str | None, category: str | None
) -> None:
    assert sex_from_identity(identity) == sex
    assert category_from_identity(identity) == category


def test_failure_threshold() -> None:
    assert failure_threshold(5) == 10
    assert failure_threshold(100) == 10
    assert failure_threshold(500) == 50


def test_backfill_recovers_categories(db_session: Session, factory: sessionmaker[Session]) -> None:
    site = standard_site()
    race_id = imported_race(db_session, site)
    site.pages[("GET", COUREUR.format(17))] = card("F", "0-34")
    site.pages[("GET", COUREUR.format(20))] = card("H", "")
    run = running_run(db_session, IngestionKind.BACKFILL_CATEGORIES, {"race_id": race_id})
    site.requests.clear()

    outcome = backfill_race(make_client(site), context_for(factory, run), race_id)

    assert (outcome.attempted, outcome.updated, outcome.aborted) == (2, 2, False)
    found = categories(db_session, race_id)
    assert found["17"] == ("Female", "0-34 F")
    assert found["20"] == ("Male", None)
    assert found["5"] == ("Male", "MA30H")
    # Only the pending bibs are looked up.
    assert site.paths() == [COUREUR.format(17), COUREUR.format(20)]
    race = db_session.get(Race, race_id)
    assert race is not None and race.needs_category_backfill is False
    # Rankings include the recovered categories.
    ranked = db_session.scalar(
        select(Result.category_position).where(Result.race_id == race_id, Result.bib == "17")
    )
    assert ranked == 1
    db_session.refresh(run)
    assert run.counters == {"attempted": 2, "updated": 2}
    assert run.state == {"cursor": "20", "pending_at_start": 2}
    assert run.progress == 1.0


def test_backfill_resumes_after_an_interruption(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    site = standard_site()
    race_id = imported_race(db_session, site)
    site.pages[("GET", COUREUR.format(17))] = card("F", "0-34")
    site.pages[("GET", COUREUR.format(20))] = card("H", "")
    run = running_run(db_session, IngestionKind.BACKFILL_CATEGORIES, {"race_id": race_id})
    site.requests.clear()

    # The worker is asked to stop: the job stops at its first checkpoint, state saved.
    with pytest.raises(Interrupted):
        backfill_race(
            make_client(site), context_for(factory, run, should_stop=lambda: True), race_id
        )
    db_session.refresh(run)
    assert run.state == {"cursor": "17", "pending_at_start": 2}
    assert run.counters == {"attempted": 1, "updated": 1}

    outcome = backfill_race(make_client(site), context_for(factory, run), race_id)

    assert site.paths() == [COUREUR.format(17), COUREUR.format(20)]
    assert (outcome.attempted, outcome.updated) == (2, 2)
    db_session.refresh(run)
    assert run.progress == 1.0


def test_dead_races_are_abandoned(db_session: Session, factory: sessionmaker[Session]) -> None:
    event = Event(code="deadrace", year=2025, name="Dead")
    db_session.add(event)
    db_session.flush()
    race = Race(event_id=event.id, code="ultra", name="Ultra", needs_category_backfill=True)
    db_session.add(race)
    db_session.flush()
    db_session.add_all(
        Result(race_id=race.id, bib=f"{n:03d}", status=ResultStatus.FINISHED) for n in range(150)
    )
    db_session.flush()
    run = running_run(db_session, IngestionKind.BACKFILL_CATEGORIES, {"race_id": race.id})
    site = FakeLiveTrail()  # every card is LiveTrail's home page: nothing to recover

    outcome = backfill_race(make_client(site), context_for(factory, run), race.id)

    # max(10, 10 % of 150) = 15 failures, then the race is abandoned.
    assert (outcome.attempted, outcome.updated, outcome.aborted) == (15, 0, True)
    db_session.refresh(race)
    assert race.needs_category_backfill is True


def test_a_cancelled_backfill_stops(db_session: Session, factory: sessionmaker[Session]) -> None:
    site = standard_site()
    race_id = imported_race(db_session, site)
    run = running_run(db_session, IngestionKind.BACKFILL_CATEGORIES, {"race_id": race_id})
    runs.request_cancel(db_session, run)

    with pytest.raises(Cancelled):
        backfill_race(make_client(site), context_for(factory, run), race_id)
    assert db_session.get(IngestionRun, run.id) is not None
