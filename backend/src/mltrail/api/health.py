import structlog
from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from mltrail.api.deps import EngineDep
from mltrail.api.problems import problem
from mltrail.db.session import migrations_at_head

log = structlog.get_logger(__name__)

router = APIRouter(tags=["health"])


@router.get("/health")
def health() -> dict[str, str]:
    """Liveness: the process is up. Never touches the database."""
    return {"status": "ok"}


@router.get("/ready", response_model=None)
def ready(engine: EngineDep) -> dict[str, str] | JSONResponse:
    """Readiness: the database is reachable and its schema is at the code's migration head."""
    try:
        with engine.connect() as conn:
            at_head = migrations_at_head(conn)
    except SQLAlchemyError:
        log.warning("database_unreachable", exc_info=True)
        return problem(503, "The database is unreachable.")
    if not at_head:
        log.warning("migrations_not_at_head")
        return problem(503, "The database schema is not up to date.")
    return {"status": "ok"}
