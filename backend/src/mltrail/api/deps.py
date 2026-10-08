import ipaddress
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import Depends, HTTPException, Request
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from mltrail.accounts.sessions import resolve_session
from mltrail.core.settings import Settings
from mltrail.core.tokens import csrf_token, tokens_match
from mltrail.db.models import User, UserRole, UserSession
from mltrail.db.session import session_scope

UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
CSRF_HEADER = "X-CSRF-Token"


def get_settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def get_engine(request: Request) -> Engine:
    engine: Engine = request.app.state.engine
    return engine


def get_session(request: Request) -> Iterator[Session]:
    yield from session_scope(request.app.state.session_factory)


SettingsDep = Annotated[Settings, Depends(get_settings)]
EngineDep = Annotated[Engine, Depends(get_engine)]
# scope="function": commit before the response is sent. With the default ("request") the
# commit ran after it, so a client could get the 204 for a login and call /me before the
# new session existed (seen as intermittent 401/403 in the end-to-end tests).
SessionDep = Annotated[Session, Depends(get_session, scope="function")]


def client_ip(request: Request) -> str | None:
    """The peer address, if it is one (test clients and some proxies report names)."""
    host = request.client.host if request.client else None
    try:
        return str(ipaddress.ip_address(host)) if host else None
    except ValueError:
        return None


def check_origin(request: Request) -> None:
    """Refuse unsafe requests sent by another site's pages (CSRF, including login CSRF).

    Browsers always send Origin on these; clients without one (curl, tests) still need a
    session and a CSRF token for anything that matters.
    """
    origin = request.headers.get("origin")
    if request.method not in UNSAFE_METHODS or origin is None:
        return
    if urlsplit(origin).netloc != request.headers.get("host"):
        raise HTTPException(403, "Cross-origin request refused.")


@dataclass(frozen=True)
class Auth:
    user: User
    session: UserSession
    csrf_token: str


def get_auth(request: Request, db: SessionDep, settings: SettingsDep) -> Auth:
    token = request.cookies.get(settings.session_cookie)
    resolved = None
    secret = settings.session_secret.get_secret_value()
    if token:
        resolved = resolve_session(db, secret=secret, token=token)
    if resolved is None:
        # Keep the cleanup of an expired session: raising would roll it back.
        db.commit()
        raise HTTPException(401, "You are not logged in.")
    session, user = resolved
    auth = Auth(user=user, session=session, csrf_token=csrf_token(secret, session.id_hash))
    if request.method in UNSAFE_METHODS:
        sent = request.headers.get(CSRF_HEADER, "")
        if not tokens_match(sent, auth.csrf_token):
            raise HTTPException(403, "Missing or invalid CSRF token.")
    return auth


AuthDep = Annotated[Auth, Depends(get_auth)]


def require_admin(auth: AuthDep) -> Auth:
    if auth.user.role is not UserRole.ADMIN:
        # 404, not 403: don't reveal admin endpoints to non-admins.
        raise HTTPException(404, "Not Found")
    return auth


AdminDep = Annotated[Auth, Depends(require_admin)]
