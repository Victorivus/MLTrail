"""RFC 9457 problem responses for every error the API returns (see docs/refactor/05-api.md)."""

from http import HTTPStatus
from typing import Any

import structlog
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from mltrail.domain.exceptions import DomainError

log = structlog.get_logger(__name__)


def problem(
    status: int,
    detail: str | None = None,
    *,
    headers: dict[str, str] | None = None,
    fields: dict[str, Any] | None = None,
    **extra: Any,
) -> JSONResponse:
    body: dict[str, Any] = {
        "type": "about:blank",
        "title": HTTPStatus(status).phrase,
        "status": status,
    }
    if detail is not None:
        body["detail"] = detail
    request_id = structlog.contextvars.get_contextvars().get("request_id")
    if request_id is not None:
        body["request_id"] = request_id
    body.update(fields or {})
    body.update(extra)
    return JSONResponse(
        body, status_code=status, headers=headers, media_type="application/problem+json"
    )


async def _http_error(_: Request, exc: HTTPException) -> JSONResponse:
    detail = exc.detail if isinstance(exc.detail, str) else None
    response = problem(exc.status_code, detail)
    if exc.headers:
        response.headers.update(exc.headers)
    return response


async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    errors = [{"loc": list(e["loc"]), "msg": e["msg"]} for e in exc.errors()]
    return problem(422, "The request is invalid.", errors=errors)


PROBLEM_TYPE_BASE = "https://mltrail.app/problems/"


async def _domain_error(_: Request, exc: DomainError) -> JSONResponse:
    fields = dict(exc.extra)
    if exc.type is not None:
        fields["type"] = PROBLEM_TYPE_BASE + exc.type
    return problem(exc.status, str(exc), fields=fields)


async def _unhandled_error(_: Request, exc: Exception) -> JSONResponse:
    # Details stay in the log; the client only gets the request id to report.
    log.exception("unhandled_error", exc_info=exc)
    return problem(500, "Something went wrong on our side.")


def install_problem_handlers(app: FastAPI) -> None:
    app.exception_handler(HTTPException)(_http_error)
    app.exception_handler(RequestValidationError)(_validation_error)
    app.exception_handler(DomainError)(_domain_error)
    app.exception_handler(Exception)(_unhandled_error)
