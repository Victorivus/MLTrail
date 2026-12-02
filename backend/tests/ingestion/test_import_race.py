from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import select, text, update
from sqlalchemy.orm import Session

from mltrail.db.models import ControlPoint, Event, Race, Result, TimingPoint, UserResult
from mltrail.ingestion.races import import_race
from mltrail.ingestion.transform import ImportFailed
from tests.api.helpers import make_user
from tests.ingestion.fake_livetrail import FakeLiveTrail, fixture, make_client, standard_site

EVENT, YEAR, RACE = "transgrancanaria", 2023, "classic"


def run_import(db: Session, site: FakeLiveTrail | None = None) -> int:
    outcome = import_race(db, make_client(site or standard_site()), EVENT, YEAR, RACE)
    db.flush()
    db.expire_all()
    return outcome.race_id


def snapshot(db: Session, race_id: int) -> dict[str, list[Any]]:
    """Every row the import writes for a race, without timestamps."""
    queries = {
        "events": "SELECT id, code, year, name, country FROM events",
        "races": "SELECT id, event_id, code, name, distance_km, elevation_gain_m,"
        " elevation_loss_m, start_at, time_zone, is_coherent, needs_category_backfill"
        " FROM races",
        "control_points": "SELECT * FROM control_points ORDER BY id",
        "results": "SELECT id, race_id, bib, surname, name, sex, category, position,"
        " sex_position, category_position, status, finish_seconds, wave_offset_seconds"
        " FROM results ORDER BY id",
        "timing_points": "SELECT * FROM timing_points ORDER BY result_id, control_point_id",
        "segment_features": "SELECT * FROM segment_features ORDER BY result_id, seq",
    }
    return {name: [tuple(r) for r in db.execute(text(sql)).all()] for name, sql in queries.items()}


def test_import_writes_the_race(db_session: Session) -> None:
    race_id = run_import(db_session)

    race = db_session.get(Race, race_id)
    assert race is not None
    event = db_session.get(Event, race.event_id)
    assert event is not None
    assert (event.code, event.year, event.name) == (EVENT, YEAR, "Transgrancanaria")
    assert race.name == "Classic 30 KM"
    assert (race.distance_km, race.elevation_gain_m, race.elevation_loss_m) == (
        Decimal("30.000"),
        1000,
        1000,
    )
    assert race.start_at == datetime(2024, 2, 24, 6, tzinfo=UTC)
    assert race.imported_at is not None
    points = db_session.scalars(
        select(ControlPoint).where(ControlPoint.race_id == race_id).order_by(ControlPoint.seq)
    ).all()
    assert [(p.seq, p.code, p.elevation_loss_m) for p in points] == [
        (1, "Salida Cla", 0),
        (2, "Tenoya", 200),
        (3, "Teror", 700),
        (4, "Meta Parqu", 1000),
    ]


def test_results_statuses_times_and_rankings(db_session: Session) -> None:
    race_id = run_import(db_session)

    results = {
        r.bib: r for r in db_session.scalars(select(Result).where(Result.race_id == race_id))
    }
    summary = {
        bib: (r.status.value, r.position, r.finish_seconds, r.sex, r.category)
        for bib, r in results.items()
    }
    assert summary == {
        "5": ("finished", 1, 6 * 3600, "Male", "MA30H"),
        "14": ("finished", 2, 7 * 3600, "Female", "SE F"),
        # Finished after midnight: 01:30 the next day.
        "17": ("finished", 3, 19 * 3600 + 30 * 60, None, None),
        "18": ("dnf", None, None, "Mixed", "V1 Mx"),
        "20": ("dnf", None, None, None, None),
    }
    assert results["5"].sex_position == 1 and results["5"].category_position == 1
    assert results["14"].sex_position == 1
    assert results["17"].sex_position is None and results["18"].sex_position is None
    assert results["5"].surname == "SIMON AYMERICH"

    passages = db_session.execute(
        select(Result.bib, ControlPoint.seq, TimingPoint.elapsed_seconds)
        .join(TimingPoint, TimingPoint.result_id == Result.id)
        .join(ControlPoint, ControlPoint.id == TimingPoint.control_point_id)
        .where(Result.race_id == race_id)
        .order_by(Result.bib, ControlPoint.seq)
    ).all()
    by_bib: dict[str, list[tuple[int, int]]] = {}
    for bib, seq, elapsed in passages:
        by_bib.setdefault(bib, []).append((seq, elapsed))
    # Splits from the runner's own start (13 s after the gun); finish times are gun times.
    assert by_bib["5"] == [(1, 0), (2, 7187), (3, 16187), (4, 21587)]
    assert by_bib["14"] == [(1, 0), (2, 8987), (4, 25187)]
    assert by_bib["18"] == [(1, 0), (2, 14387)]
    assert "20" not in by_bib
    assert results["5"].wave_offset_seconds == 13


def test_segment_features_and_coherence_are_rebuilt(db_session: Session) -> None:
    race_id = run_import(db_session)

    rows = db_session.execute(
        text(
            "SELECT r.bib, sf.seq, sf.segment_seconds FROM segment_features sf"
            " JOIN results r ON r.id = sf.result_id WHERE r.race_id = :id AND r.bib = '5'"
            " ORDER BY sf.seq"
        ),
        {"id": race_id},
    ).all()
    assert [(seq, s) for _, seq, s in rows] == [(0, 21587), (2, 7187), (3, 9000), (4, 5400)]
    race = db_session.get(Race, race_id)
    assert race is not None and race.is_coherent is True


def test_missing_categories_flag_a_backfill(db_session: Session) -> None:
    outcome = import_race(db_session, make_client(standard_site()), EVENT, YEAR, RACE)

    # 2 of 5 results have neither a category nor a sex: above the 10 % threshold.
    assert outcome.needs_category_backfill and outcome.flagged_now
    again = import_race(db_session, make_client(standard_site()), EVENT, YEAR, RACE)
    assert again.needs_category_backfill and not again.flagged_now


def test_reimporting_is_idempotent(db_session: Session) -> None:
    race_id = run_import(db_session)
    before = snapshot(db_session, race_id)

    assert run_import(db_session) == race_id

    assert snapshot(db_session, race_id) == before
    assert sum(len(rows) for rows in before.values()) > 30


def test_reimporting_keeps_claims_and_backfilled_categories(db_session: Session) -> None:
    race_id = run_import(db_session)
    result = db_session.scalars(
        select(Result).where(Result.race_id == race_id, Result.bib == "17")
    ).one()
    result.sex, result.category = "Female", "0-34 F"
    user = make_user(db_session)
    db_session.add(UserResult(user_id=user.id, result_id=result.id))
    db_session.flush()

    run_import(db_session)

    again = db_session.scalars(
        select(Result).where(Result.race_id == race_id, Result.bib == "17")
    ).one()
    assert again.id == result.id
    assert (again.sex, again.category) == ("Female", "0-34 F")
    assert db_session.get(UserResult, (user.id, result.id)) is not None


def test_reimporting_follows_livetrail_changes(db_session: Session) -> None:
    race_id = run_import(db_session)
    site = standard_site()
    # A runner disappeared and the course gained a control point.
    results = fixture("results_classic.xml").replace(
        b'<l n="" doss="20" nom="NOBODY" prenom="Ann" cat="" />', b""
    )
    site.pages[("POST", "/histo/transgrancanaria_2023/passages.php#classic")] = results
    parcours = fixture("parcours.xml").replace(
        b'<pt idpt="110"',
        b'<pt idpt="99" n="Extra" nc="Extra" km="25" d="950" a="100" /><pt idpt="110"',
    )
    site.pages[("GET", "/histo/transgrancanaria_2023/parcours.php")] = parcours

    run_import(db_session, site)

    bibs = set(db_session.scalars(select(Result.bib).where(Result.race_id == race_id)))
    assert bibs == {"5", "14", "17", "18"}
    codes = db_session.scalars(
        select(ControlPoint.code).where(ControlPoint.race_id == race_id).order_by(ControlPoint.seq)
    ).all()
    assert codes == ["Salida Cla", "Tenoya", "Teror", "Extra", "Meta Parqu"]
    finish = db_session.scalar(
        select(TimingPoint.elapsed_seconds)
        .join(ControlPoint, ControlPoint.id == TimingPoint.control_point_id)
        .join(Result, Result.id == TimingPoint.result_id)
        .where(Result.bib == "5", ControlPoint.code == "Meta Parqu")
    )
    assert finish == 21587


def test_the_known_event_name_is_kept(db_session: Session) -> None:
    db_session.add(Event(code=EVENT, year=YEAR, name="Transgrancanaria HG"))
    db_session.flush()
    site = standard_site()

    run_import(db_session, site)

    assert db_session.scalar(select(Event.name).where(Event.code == EVENT)) == "Transgrancanaria HG"
    assert "/phpFonctions/homeFunctions.php" not in site.paths()


def test_unknown_races_fail_without_writing(db_session: Session) -> None:
    client = make_client(standard_site())

    with pytest.raises(ImportFailed, match="no race 'nope'"):
        import_race(db_session, client, EVENT, YEAR, "nope")
    with pytest.raises(ImportFailed, match="no utmb 2024"):
        import_race(db_session, client, "utmb", 2024, "ccc")
    with pytest.raises(ImportFailed, match="no course"):
        import_race(db_session, client, EVENT, YEAR, "kids")

    assert db_session.scalar(select(Race.id)) is None


def test_importing_a_withdrawn_race_clears_the_flag(db_session: Session) -> None:
    race_id = run_import(db_session)
    db_session.execute(update(Race).values(withdrawn_at=datetime(2026, 1, 1, tzinfo=UTC)))

    run_import(db_session)

    race = db_session.get(Race, race_id)
    assert race is not None and race.withdrawn_at is None


HOME = ("GET", "/histo/transgrancanaria_2023/")
SCHEDULE = b'<d><e id="classic"><info dtdep="2024-02-24 06:00:00" tz="0" launched="1" />'
SCHEDULE += b'<hasFinisher v="1" /></e></d>'


def test_import_stores_livetrails_schedule(db_session: Session) -> None:
    site = standard_site()
    site.pages[HOME] = SCHEDULE

    race = db_session.get(Race, run_import(db_session, site))

    assert race is not None
    assert (race.planned_start_at, race.launched) == (datetime(2024, 2, 24, 6, tzinfo=UTC), True)


def test_an_edition_without_schedule_keeps_the_stored_one(db_session: Session) -> None:
    site = standard_site()
    site.pages[HOME] = SCHEDULE
    run_import(db_session, site)
    del site.pages[HOME]  # LiveTrail answers with its (HTML) home page instead

    race = db_session.get(Race, run_import(db_session, site))

    assert race is not None
    assert (race.planned_start_at, race.launched) == (datetime(2024, 2, 24, 6, tzinfo=UTC), True)
