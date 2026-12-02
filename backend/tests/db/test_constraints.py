"""The invariants the schema enforces itself, so application code can rely on them."""

import pytest
from sqlalchemy import Text, func, literal_column, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from mltrail.db.models import NAME_SEARCH_EXPR, Event, Model, ModelStatus, Race, Result, User


def make_user(session: Session, name: str = "ana") -> User:
    user = User(username=name, email=f"{name}@example.com", password_hash="x")
    session.add(user)
    session.flush()
    return user


def make_model(session: Session, user: User, **kwargs: object) -> Model:
    model = Model(
        user_id=user.id, algorithm="gbr", feature_schema_version=1, training_set=[], **kwargs
    )
    session.add(model)
    session.flush()
    return model


def test_usernames_are_case_insensitive(db_session: Session) -> None:
    make_user(db_session, "Ana")

    with pytest.raises(IntegrityError):
        db_session.add(User(username="ana", email="other@example.com", password_hash="x"))
        db_session.flush()


def test_one_active_model_per_user(db_session: Session) -> None:
    user = make_user(db_session)
    make_model(db_session, user, status=ModelStatus.SUCCEEDED, is_active=True)

    with pytest.raises(IntegrityError):
        make_model(db_session, user, status=ModelStatus.SUCCEEDED, is_active=True)


def test_one_training_in_flight_per_user(db_session: Session) -> None:
    user = make_user(db_session)
    make_model(db_session, user, status=ModelStatus.QUEUED)

    with pytest.raises(IntegrityError):
        make_model(db_session, user, status=ModelStatus.RUNNING)


def test_users_train_independently(db_session: Session) -> None:
    for name in ("ana", "ben"):
        user = make_user(db_session, name)
        make_model(db_session, user, status=ModelStatus.QUEUED)
        make_model(db_session, user, status=ModelStatus.SUCCEEDED, is_active=True)


def test_artifact_is_not_loaded_by_default(db_session: Session) -> None:
    user = make_user(db_session)
    model = make_model(db_session, user, artifact=b"blob")
    db_session.expunge_all()

    statement = str(select(Model).compile(db_session.get_bind()))

    assert "artifact," not in statement and "artifact\n" not in statement
    assert model.id is not None


def test_name_search_is_accent_insensitive_and_uses_the_index(db_session: Session) -> None:
    event = Event(code="utmb", year=2024, name="UTMB")
    db_session.add(event)
    db_session.flush()
    race = Race(event_id=event.id, code="ccc", name="CCC")
    db_session.add(race)
    db_session.flush()
    db_session.add(Result(race_id=race.id, bib="1", surname="García", name="José"))
    db_session.flush()

    expr = literal_column(NAME_SEARCH_EXPR, type_=Text)
    found = db_session.scalar(
        select(func.count()).select_from(Result).where(expr.op("%")(func.f_unaccent("garcia")))
    )
    db_session.execute(text("SET LOCAL enable_seqscan = off"))
    plan = "\n".join(
        db_session.scalars(
            text(f"EXPLAIN SELECT id FROM results WHERE {NAME_SEARCH_EXPR} % 'garcia'")
        )
    )

    assert found == 1
    assert "results_name_trgm" in plan
