from datetime import datetime

from fastapi import APIRouter, Request
from pydantic import EmailStr
from sqlalchemy import select

from mltrail.accounts import audit
from mltrail.accounts.invites import create_invite
from mltrail.accounts.sessions import revoke_all_sessions
from mltrail.api.deps import AdminDep, SessionDep, SettingsDep, client_ip
from mltrail.api.schemas import Schema
from mltrail.db.models import User, UserRole
from mltrail.domain.exceptions import Conflict, NotFound

router = APIRouter(prefix="/admin", tags=["admin"])


class UserOut(Schema):
    id: int
    username: str
    email: str
    role: UserRole
    is_active: bool
    created_at: datetime
    last_login_at: datetime | None


class UserList(Schema):
    items: list[UserOut]


@router.get("/users")
def list_users(_: AdminDep, db: SessionDep) -> UserList:
    users = db.scalars(select(User).order_by(User.username))
    return UserList(items=[UserOut.model_validate(u) for u in users])


class UserUpdate(Schema):
    role: UserRole | None = None
    is_active: bool | None = None


@router.patch("/users/{user_id}")
def update_user(
    user_id: int, body: UserUpdate, auth: AdminDep, request: Request, db: SessionDep
) -> UserOut:
    user = db.get(User, user_id)
    if user is None:
        raise NotFound("No such user.")
    if user.id == auth.user.id:
        raise Conflict("You can't change your own role or deactivate yourself.")
    before = {"role": user.role.value, "is_active": user.is_active}
    if body.role is not None:
        user.role = body.role
    if body.is_active is not None:
        user.is_active = body.is_active
    after = {"role": user.role.value, "is_active": user.is_active}
    if after != before:
        # A new role or a deactivation takes effect immediately, on every device.
        revoke_all_sessions(db, user_id=user.id)
        audit.record(
            db,
            "admin.user.update",
            user_id=auth.user.id,
            ip=client_ip(request),
            target_user_id=user.id,
            before=before,
            after=after,
        )
    return UserOut.model_validate(user)


class InviteRequest(Schema):
    email: EmailStr


class InviteOut(Schema):
    # Shown once: only its hash is stored.
    token: str
    path: str
    expires_at: datetime


@router.post("/invites", status_code=201)
def invite(
    body: InviteRequest, auth: AdminDep, request: Request, db: SessionDep, settings: SettingsDep
) -> InviteOut:
    new = create_invite(
        db,
        secret=settings.session_secret.get_secret_value(),
        email=body.email,
        created_by=auth.user.id,
    )
    audit.record(db, "invite.create", user_id=auth.user.id, ip=client_ip(request), email=body.email)
    return InviteOut(token=new.token, path=f"/invite/{new.token}", expires_at=new.expires_at)
