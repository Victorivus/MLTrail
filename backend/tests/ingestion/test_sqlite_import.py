from pathlib import Path

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from mltrail.core.passwords import verify_password
from mltrail.db.models import (
    ControlPoint,
    Event,
    Model,
    Race,
    Result,
    ResultStatus,
    SegmentFeature,
    TimingPoint,
    User,
    UserResult,
    UserRole,
)
from mltrail.ingestion.sqlite_import import import_sqlite, iter_legacy_event_ids, open_readonly
from tests.ingestion import legacy_db


@pytest.fixture(scope="module")
def legacy_path(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return legacy_db.build(tmp_path_factory.mktemp("legacy") / "events.db")


def run_import(db: Session, path: Path, **kwargs: object) -> None:
    with open_readonly(path) as source:
        report = import_sqlite(db.connection(), source, **kwargs)  # type: ignore[arg-type]
    assert report.ok, report.render()


def race(db: Session, code: str) -> Race:
    return db.scalars(select(Race).where(Race.code == code)).one()


def result(db: Session, bib: str) -> Result:
    return db.scalars(select(Result).where(Result.bib == bib)).one()


def test_catalog_is_imported(db_session: Session, legacy_path: Path) -> None:
    run_import(db_session, legacy_path)

    utmb = db_session.get(Event, 10)
    assert utmb is not None and utmb.year == 2024 and utmb.country == "France"
    assert db_session.get(Event, 11).country is None  # type: ignore[union-attr]
    ccc = race(db_session, "ccc")
    assert float(ccc.distance_km or 0) == 100.123
    # The race's descent comes from its control points, not the duplicated D+.
    assert (ccc.elevation_gain_m, ccc.elevation_loss_m) == (6000, 6100)
    assert ccc.start_at is not None and ccc.start_at.isoformat() == "2024-08-30T09:00:00+00:00"
    assert ccc.needs_category_backfill
    cps = db_session.scalars(
        select(ControlPoint).where(ControlPoint.race_id == ccc.id).order_by(ControlPoint.seq)
    ).all()
    assert [(cp.seq, cp.code, cp.elevation_loss_m) for cp in cps] == [
        (1, "Start", 0),
        (2, "Champex", 1500),
        (3, "Finish", 6100),
    ]


def test_start_times_without_a_date_are_left_empty(db_session: Session, legacy_path: Path) -> None:
    run_import(db_session, legacy_path)

    kids = race(db_session, "empty")
    assert kids.start_at is None and kids.is_coherent is None


def test_integer_typed_race_ids_still_match(db_session: Session, legacy_path: Path) -> None:
    run_import(db_session, legacy_path)

    tor = race(db_session, "1")
    count = len(
        db_session.scalars(select(ControlPoint).where(ControlPoint.race_id == tor.id)).all()
    )
    assert count == 3


def test_results_and_times(db_session: Session, legacy_path: Path) -> None:
    run_import(db_session, legacy_path)

    finisher, dnf, slow = result(db_session, "1"), result(db_session, "2"), result(db_session, "3")
    assert (finisher.status, finisher.finish_seconds) == (ResultStatus.FINISHED, 72_000)
    assert (finisher.surname, finisher.sex, finisher.category) == ("GARCÍA", "Male", "SE-M")
    assert (dnf.status, dnf.finish_seconds, dnf.position) == (ResultStatus.DNF, None, None)
    assert slow.finish_seconds == 101 * 3600 + 30 * 60
    assert (slow.position, slow.sex_position, slow.category_position) == (2, 1, 1)


def test_negative_sentinel_times_are_dropped(db_session: Session, legacy_path: Path) -> None:
    run_import(db_session, legacy_path)

    dnf = result(db_session, "2")
    elapsed = db_session.scalars(
        select(TimingPoint.elapsed_seconds).where(TimingPoint.result_id == dnf.id)
    ).all()
    assert elapsed == [0]


def test_segment_features_follow_the_legacy_definition(
    db_session: Session, legacy_path: Path
) -> None:
    run_import(db_session, legacy_path)

    finisher = result(db_session, "1")
    rows = db_session.scalars(
        select(SegmentFeature)
        .where(SegmentFeature.result_id == finisher.id)
        .order_by(SegmentFeature.seq)
    ).all()
    as_tuples = [
        (
            r.seq,
            round(r.dist_segment, 3),
            round(r.dist_cumul, 3),
            r.elevation_pos_segment,
            r.elevation_neg_segment,
            r.elevation_neg_cumul,
            r.segment_seconds,
        )
        for r in rows
    ]
    assert as_tuples == [
        (0, 100.123, 100.123, 6000, -6100, -6100, 72_000),  # whole race
        (2, 30.5, 30.5, 2000, -1500, -1500, 21_600),  # no row ends at the start line
        (3, 69.623, 100.123, 4000, -4600, -6100, 50_400),
    ]
    assert {round(r.dist_total, 3) for r in rows} == {100.123}
    assert {r.elevation_neg_total for r in rows} == {-6100}


def test_non_finishers_get_no_whole_race_row(db_session: Session, legacy_path: Path) -> None:
    run_import(db_session, legacy_path)

    dnf = result(db_session, "2")
    seqs = db_session.scalars(
        select(SegmentFeature.seq).where(SegmentFeature.result_id == dnf.id)
    ).all()
    assert seqs == []


def test_coherence_flags(db_session: Session, legacy_path: Path) -> None:
    run_import(db_session, legacy_path)

    assert race(db_session, "ccc").is_coherent is True
    assert race(db_session, "1").is_coherent is False


def test_users_claims_and_models(db_session: Session, legacy_path: Path) -> None:
    run_import(db_session, legacy_path, admins=["vic"])

    vic = db_session.get(User, 2)
    assert vic is not None and vic.role is UserRole.ADMIN
    assert verify_password(legacy_db.LEGACY_PASSWORD, vic.password_hash)[0]
    claim = db_session.scalars(select(UserResult)).one()
    assert claim.result_id == result(db_session, "1").id and claim.include_in_training
    model = db_session.scalars(select(Model)).one()
    assert model.user_id == 2 and model.is_active
    # Training rows that no longer exist are dropped rather than failing the import.
    assert model.training_set == [result(db_session, "1").id]
    assert model.artifact == b"model-bytes" and model.hyperparams == {"learning_rate": 0.1}


def test_new_rows_get_fresh_ids(db_session: Session, legacy_path: Path) -> None:
    run_import(db_session, legacy_path)

    db_session.add(Event(code="new", year=2026, name="New"))
    db_session.add(User(username="new", email="new@example.com", password_hash="x"))
    db_session.flush()


def test_refuses_to_import_twice_without_replace(db_session: Session, legacy_path: Path) -> None:
    run_import(db_session, legacy_path)

    with open_readonly(legacy_path) as source, pytest.raises(RuntimeError, match="not empty"):
        import_sqlite(db_session.connection(), source)


def test_replace_is_idempotent(db_session: Session, legacy_path: Path) -> None:
    run_import(db_session, legacy_path)
    first = db_session.scalars(select(SegmentFeature.segment_seconds)).all()

    run_import(db_session, legacy_path, replace=True)

    assert sorted(db_session.scalars(select(SegmentFeature.segment_seconds)).all()) == sorted(first)
    assert len(db_session.scalars(select(Result)).all()) == 4


def test_subset_of_events(db_session: Session, legacy_path: Path) -> None:
    with open_readonly(legacy_path) as source:
        events = list(iter_legacy_event_ids(source, ["tor:2023"]))

    run_import(db_session, legacy_path, events=events)

    assert [e.code for e in db_session.scalars(select(Event))] == ["tor"]
    assert db_session.scalars(select(UserResult)).all() == []


def test_source_is_never_modified(legacy_path: Path) -> None:
    with open_readonly(legacy_path) as source, pytest.raises(Exception, match="readonly"):
        source.execute("DELETE FROM events")
