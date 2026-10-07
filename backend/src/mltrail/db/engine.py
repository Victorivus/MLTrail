from sqlalchemy import Engine, create_engine, make_url

from mltrail.core.settings import Settings


def make_engine(settings: Settings) -> Engine:
    url = make_url(settings.database_url.unicode_string())
    # A bare postgresql:// would make SQLAlchemy look for psycopg2; we ship psycopg 3.
    if url.drivername == "postgresql":
        url = url.set(drivername="postgresql+psycopg")
    return create_engine(url, pool_pre_ping=True, connect_args={"connect_timeout": 5})
