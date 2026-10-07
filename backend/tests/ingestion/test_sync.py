from datetime import date

from sqlalchemy import select, update
from sqlalchemy.orm import Session, sessionmaker

from mltrail.db.models import Event, IngestionKind, IngestionRun, Race, RunStatus
from mltrail.ingestion.sync import skip_race, sync_catalog
from tests.ingestion.conftest import context_for, running_run
from tests.ingestion.fake_livetrail import fixture, make_client, standard_site

TODAY = date(2026, 10, 8)


def queued_imports(db: Session) -> list[dict[str, object]]:
    return [
        dict(p)
        for p in db.scalars(
            select(IngestionRun.params)
            .where(
                IngestionRun.kind == IngestionKind.IMPORT_RACE,
                IngestionRun.status == RunStatus.QUEUED,
            )
            .order_by(IngestionRun.id)
        )
    ]


def test_skipped_races() -> None:
    assert skip_race("maxirace", "Orientation Nocturne")
    assert skip_race("anything", "Course des Partenaires")
    assert not skip_race("utmb", "UTMB")


def test_sync_queues_the_races_of_new_editions(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    site = standard_site()
    run = running_run(db_session, IngestionKind.SYNC_CATALOG)
    ctx = context_for(factory, run)

    result = sync_catalog(make_client(site), ctx, today=TODAY)

    assert queued_imports(db_session) == [
        {"event_code": "transgrancanaria", "year": 2023, "race_code": "classic"},
        {"event_code": "transgrancanaria", "year": 2023, "race_code": "loops"},
    ]
    assert result == {"editions_new": 3, "races_queued": 2}
    assert ctx.counters == {
        "events": 3,
        "editions_new": 3,  # transgrancanaria 2022 and 2023, saintelyon 2021
        "editions_empty": 2,  # LiveTrail has no pages for two of them
        "races_skipped": 1,  # "Course des partenaires"
        "races_queued": 2,
    }
    # The edition is now known (named as LiveTrail does), so the next sync skips it.
    assert (
        db_session.scalar(
            select(Event.name).where(Event.code == "transgrancanaria", Event.year == 2023)
        )
        == "Transgrancanaria"
    )
    db_session.refresh(run)
    assert run.progress == 1.0


def test_sync_probes_the_current_year(db_session: Session, factory: sessionmaker[Session]) -> None:
    site = standard_site()
    site.add_edition("newtrail_2026", races=fixture("races.xml"), parcours=fixture("parcours.xml"))
    run = running_run(db_session, IngestionKind.SYNC_CATALOG)
    ctx = context_for(factory, run)

    sync_catalog(make_client(site), ctx, today=TODAY)

    assert ctx.counters["editions_probed_found"] == 1
    queued = {(p["event_code"], p["race_code"]) for p in queued_imports(db_session)}
    assert ("newtrail", "classic") in queued
    # The probe's race list is reused: newtrail 2026's passages page is fetched once.
    assert site.paths().count("/histo/newtrail_2026/passages.php") == 1


def test_a_second_sync_finds_nothing_new(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    site = standard_site()
    first = context_for(factory, running_run(db_session, IngestionKind.SYNC_CATALOG))
    sync_catalog(make_client(site), first, today=TODAY, probe_current_year=False)
    db_session.execute(
        update(IngestionRun)
        .where(IngestionRun.kind == IngestionKind.SYNC_CATALOG)
        .values(status=RunStatus.SUCCEEDED)
    )

    second = context_for(factory, running_run(db_session, IngestionKind.SYNC_CATALOG))
    result = sync_catalog(make_client(site), second, today=TODAY, probe_current_year=False)

    # The two empty editions are looked at again; the imported one isn't.
    assert result == {"editions_new": 2, "races_queued": 0}
    assert len(queued_imports(db_session)) == 2


def test_races_already_imported_are_not_queued(
    db_session: Session, factory: sessionmaker[Session]
) -> None:
    event = Event(code="transgrancanaria", year=2023, name="TGC")
    db_session.add(event)
    db_session.flush()
    db_session.add(Race(event_id=event.id, code="classic", name="Classic"))
    db_session.flush()
    site = standard_site()
    # Known editions are skipped altogether, as the legacy --update diff did.
    run = running_run(db_session, IngestionKind.SYNC_CATALOG)

    result = sync_catalog(
        make_client(site), context_for(factory, run), today=TODAY, probe_current_year=False
    )

    assert result["races_queued"] == 0
    assert "/histo/transgrancanaria_2023/parcours.php" not in site.paths()
