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


def test_manual_results_migration_keeps_livetrail_rows(engine: Engine) -> None:
    with engine.connect() as conn, conn.begin() as tx:
        config = alembic_config()
        config.attributes["connection"] = conn
        command.downgrade(config, "0004")
        conn.execute(text("INSERT INTO events (code, year, name) VALUES ('utmb', 2024, 'UTMB')"))
        command.upgrade(config, "0006")
        # Every existing row came from LiveTrail.
        assert conn.execute(text("SELECT source::text, owner_user_id FROM events")).all() == [
            ("livetrail", None)
        ]
        user = conn.scalar(
            text(
                "INSERT INTO users (username, email, password_hash)"
                " VALUES ('ana', 'ana@example.com', 'x') RETURNING id"
            )
        )
        conn.execute(
            text(
                "INSERT INTO events (code, year, name, source, owner_user_id)"
                " VALUES ('manual-1', 2024, 'Mine', 'manual', :user)"
            ),
            {"user": user},
        )

        # Rows users made have no place in the older schema; LiveTrail's stay.
        command.downgrade(config, "0004")
        assert conn.execute(text("SELECT code FROM events")).scalars().all() == ["utmb"]
        command.upgrade(config, "head")
        assert migrations_at_head(conn)
        tx.rollback()
