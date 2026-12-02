from alembic import context
from sqlalchemy import Connection

from mltrail.core.settings import Settings
from mltrail.db.engine import make_engine
from mltrail.db.models import Base
from mltrail.db.session import include_in_autogenerate

target_metadata = Base.metadata


def run(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        include_object=include_in_autogenerate,
    )
    with context.begin_transaction():
        context.run_migrations()


# Callers (tests, scripts) can pass an open connection; otherwise use the environment.
connection = context.config.attributes.get("connection")
if connection is not None:
    run(connection)
else:
    with make_engine(Settings()).connect() as conn:
        run(conn)
