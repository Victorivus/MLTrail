from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import Field
from sqlalchemy import select

from mltrail.accounts import audit
from mltrail.accounts.login import authenticate, check_rate_limit
from mltrail.accounts.sessions import (
    NewSession,
    create_session,
    revoke_all_sessions,
    revoke_session,
)
from mltrail.api.deps import AuthDep, SessionDep, SettingsDep, client_ip
from mltrail.api.problems import problem
from mltrail.api.schemas import AnyPassword, NewPassword, Schema
from mltrail.core.passwords import hash_password, verify_password
from mltrail.core.settings import Settings
from mltrail.db.models import UserRole, UserSession

router = APIRouter(prefix="/auth", tags=["auth"])


def set_session_cookie(response: Response, settings: Settings, new: NewSession) -> None:
    response.set_cookie(
        settings.session_cookie,
        new.token,
        # Without "remember me" it's a browser-session cookie; the server enforces lifetimes.
        expires=new.expires_at if new.remember else None,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )


class LoginRequest(Schema):
    username: Annotated[str, Field(min_length=1, max_length=64)]
    password: AnyPassword
    remember_me: bool = False


@router.post("/login", status_code=204, response_model=None)
def login(body: LoginRequest, request: Request, db: SessionDep, settings: SettingsDep) -> Response:
    ip = client_ip(request)
    limited = check_rate_limit(db, ip=ip, username=body.username)
    if limited is not None:
        audit.record(db, "login.rate_limited", ip=ip, username=body.username.lower())
        return problem(
            429,
            "Too many failed attempts. Try again later.",
            headers={"Retry-After": str(limited.retry_after_seconds)},
        )
    user = authenticate(db, username=body.username, password=body.password, ip=ip)
    if user is None:
        # Returned, not raised, so the audit entry is committed.
        return problem(401, "Wrong username or password.")
    new = create_session(
        db,
        user,
        secret=settings.session_secret.get_secret_value(),
        remember=body.remember_me,
        user_agent=request.headers.get("user-agent"),
        ip=ip,
    )
    response = Response(status_code=204)
    set_session_cookie(response, settings, new)
    return response


@router.post("/logout", status_code=204)
def logout(auth: AuthDep, request: Request, db: SessionDep, settings: SettingsDep) -> Response:
    db.delete(auth.session)
    audit.record(db, "logout", user_id=auth.user.id, ip=client_ip(request))
    response = Response(status_code=204)
    response.delete_cookie(
        settings.session_cookie,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )
    return response


class Me(Schema):
    id: int
    username: str
    email: str
    role: UserRole
    # Echo it in X-CSRF-Token on unsafe requests.
    csrf_token: str


@router.get("/me")
def me(auth: AuthDep) -> Me:
    user = auth.user
    return Me(
        id=user.id,
        username=user.username,
        email=user.email,
        role=user.role,
        csrf_token=auth.csrf_token,
    )


class PasswordChange(Schema):
    current_password: AnyPassword
    new_password: NewPassword


@router.post("/password", status_code=204, response_model=None)
def change_password(
    body: PasswordChange, auth: AuthDep, request: Request, db: SessionDep
) -> Response:
    valid, _ = verify_password(body.current_password, auth.user.password_hash)
    if not valid:
        return problem(400, "Your current password is wrong.")
    auth.user.password_hash = hash_password(body.new_password)
    revoke_all_sessions(db, user_id=auth.user.id, keep=auth.session.id_hash)
    audit.record(db, "password.change", user_id=auth.user.id, ip=client_ip(request))
    return Response(status_code=204)


class SessionOut(Schema):
    id: str
    created_at: datetime
    last_seen_at: datetime
    user_agent: str | None
    ip: str | None
    current: bool


class SessionList(Schema):
    items: list[SessionOut]


@router.get("/sessions")
def list_sessions(auth: AuthDep, db: SessionDep) -> SessionList:
    rows = db.scalars(
        select(UserSession)
        .where(UserSession.user_id == auth.user.id)
        .order_by(UserSession.last_seen_at.desc())
    )
    return SessionList(
        items=[
            SessionOut(
                id=row.id_hash.hex(),
                created_at=row.created_at,
                last_seen_at=row.last_seen_at,
                user_agent=row.user_agent,
                ip=str(row.ip) if row.ip else None,
                current=row.id_hash == auth.session.id_hash,
            )
            for row in rows
        ]
    )


@router.delete("/sessions", status_code=204)
def revoke_other_sessions(auth: AuthDep, db: SessionDep, others: Annotated[bool, Query()]) -> None:
    """Log out other devices. `others=true` is required so a bare DELETE does nothing."""
    if not others:
        raise HTTPException(400, "Only others=true is supported.")
    revoke_all_sessions(db, user_id=auth.user.id, keep=auth.session.id_hash)


@router.delete("/sessions/{session_id}", status_code=204)
def revoke_one_session(session_id: str, auth: AuthDep, db: SessionDep) -> None:
    try:
        id_hash = bytes.fromhex(session_id)
    except ValueError:
        raise HTTPException(404, "Not Found") from None
    if not revoke_session(db, user_id=auth.user.id, id_hash=id_hash):
        raise HTTPException(404, "Not Found")
