import structlog
from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from mltrail.api.deps import EngineDep
from mltrail.api.problems import problem

log = structlog.get_logger(__name__)

router = APIRouter(tags=["health"])


@router.get("/health")
def health() -> dict[str, str]:
    """Liveness: the process is up. Never touches the database."""
    return {"status": "ok"}


@router.get("/ready", response_model=None)
def ready(engine: EngineDep) -> dict[str, str] | JSONResponse:
    """Readiness: the database is reachable."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except SQLAlchemyError:
        log.warning("database_unreachable", exc_info=True)
        return problem(503, "The database is unreachable.")
    return {"status": "ok"}
