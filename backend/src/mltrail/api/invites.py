from fastapi import APIRouter, Request, Response

from mltrail.accounts import audit
from mltrail.accounts.invites import accept_invite
from mltrail.accounts.sessions import create_session
from mltrail.api.auth import set_session_cookie
from mltrail.api.deps import SessionDep, SettingsDep, client_ip
from mltrail.api.schemas import NewPassword, Schema, Username

router = APIRouter(prefix="/invites", tags=["auth"])


class InviteAcceptance(Schema):
    username: Username
    password: NewPassword


@router.post("/{token}/accept", status_code=204)
def accept(
    token: str, body: InviteAcceptance, request: Request, db: SessionDep, settings: SettingsDep
) -> Response:
    secret = settings.session_secret.get_secret_value()
    user = accept_invite(
        db, secret=secret, token=token, username=body.username, password=body.password
    )
    ip = client_ip(request)
    audit.record(db, "invite.accept", user_id=user.id, ip=ip)
    new = create_session(
        db,
        user,
        secret=secret,
        remember=False,
        user_agent=request.headers.get("user-agent"),
        ip=ip,
    )
    response = Response(status_code=204)
    set_session_cookie(response, settings, new)
    return response
