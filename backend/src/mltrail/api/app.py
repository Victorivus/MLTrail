from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI

from mltrail.api import (
    admin,
    auth,
    catalog,
    courses,
    health,
    imports,
    ingestion,
    invites,
    me,
    predictions,
)
from mltrail.api.deps import check_origin
from mltrail.api.middleware import request_context
from mltrail.api.problems import PROBLEM_RESPONSES, install_problem_handlers
from mltrail.core.logging import configure_logging
from mltrail.core.settings import Environment, Settings
from mltrail.db.engine import make_engine
from mltrail.db.session import make_session_factory
from mltrail.terrain.tiles import TileCache


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build the API. uvicorn calls it with no arguments (`--factory`); tests pass settings."""
    settings = settings or Settings()
    configure_logging(settings.log_level, json=settings.log_json)
    engine = make_engine(settings)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        engine.dispose()

    interactive_docs = settings.environment is not Environment.PROD
    app = FastAPI(
        title="MLTrail API",
        lifespan=lifespan,
        openapi_url="/api/openapi.json",
        docs_url="/api/docs" if interactive_docs else None,
        redoc_url=None,
        dependencies=[Depends(check_origin)],
    )
    app.state.settings = settings
    app.state.engine = engine
    app.state.session_factory = make_session_factory(engine)
    app.state.tiles = TileCache(settings.dem_cache_dir)

    install_problem_handlers(app)
    app.middleware("http")(request_context)
    routers = (health, auth, invites, admin, ingestion, catalog, me, courses, predictions, imports)
    for module in routers:
        app.include_router(module.router, prefix="/api", responses=PROBLEM_RESPONSES)
    return app
