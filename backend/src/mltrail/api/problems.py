"""RFC 9457 problem responses for every error the API returns (see docs/refactor/05-api.md)."""

from http import HTTPStatus
from typing import Any

import structlog
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict
from sqlalchemy.exc import DataError
from starlette.exceptions import HTTPException

from mltrail.domain.exceptions import DomainError

log = structlog.get_logger(__name__)


class FieldError(BaseModel):
    loc: list[str | int]
    msg: str


class Problem(BaseModel):
    """RFC 9457 problem details, the body of every error response."""

    model_config = ConfigDict(extra="allow")

    type: str
    title: str
    status: int
    detail: str | None = None
    # Shown to users so they can report the failing request.
    request_id: str | None = None
    # Validation failures only.
    errors: list[FieldError] | None = None


# Declared on every route, so the generated client types every error the API can return.
PROBLEM_RESPONSES: dict[int | str, dict[str, Any]] = {
    status: {
        "model": Problem,
        "content": {"application/problem+json": {}},
        "description": HTTPStatus(status).phrase,
    }
    for status in (400, 401, 403, 404, 409, 413, 415, 422, 429, 500, 503)
}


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


async def _data_error(_: Request, exc: DataError) -> JSONResponse:
    # A value the client sent can't be represented by the database (e.g. an integer id past
    # the 64-bit range). That's a bad request, not a server fault; the detail stays generic.
    log.info("data_error", exc_info=exc)
    return problem(400, "A value in the request is out of range.")


async def _unhandled_error(_: Request, exc: Exception) -> JSONResponse:
    # Details stay in the log; the client only gets the request id to report.
    log.exception("unhandled_error", exc_info=exc)
    return problem(500, "Something went wrong on our side.")


def install_problem_handlers(app: FastAPI) -> None:
    app.exception_handler(HTTPException)(_http_error)
    app.exception_handler(RequestValidationError)(_validation_error)
    app.exception_handler(DomainError)(_domain_error)
    app.exception_handler(DataError)(_data_error)
    app.exception_handler(Exception)(_unhandled_error)
