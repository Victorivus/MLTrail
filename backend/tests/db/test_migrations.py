from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from sqlalchemy import Engine, inspect, text
from sqlalchemy.orm import Session

from mltrail.db.models import Base
from mltrail.db.session import alembic_config, include_in_autogenerate, migrations_at_head


def test_models_match_the_migrations(engine: Engine) -> None:
    with engine.connect() as conn:
        context = MigrationContext.configure(conn, opts={"include_object": include_in_autogenerate})
        diff = compare_metadata(context, Base.metadata)

    assert diff == []


def test_downgrade_then_upgrade_round_trips(engine: Engine) -> None:
    # Postgres DDL is transactional, so the round trip is rolled back afterwards.
    with engine.connect() as conn, conn.begin() as tx:
        config = alembic_config()
        config.attributes["connection"] = conn
        command.downgrade(config, "base")
        assert inspect(conn).get_table_names() == ["alembic_version"]
        command.upgrade(config, "head")
        assert migrations_at_head(conn)
        tx.rollback()


def test_schema_behind_head_is_detected(db_session: Session) -> None:
    db_session.execute(text("DELETE FROM alembic_version"))

    assert not migrations_at_head(db_session.connection())
