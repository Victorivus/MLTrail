"""Server-side sessions (docs/refactor/07-security.md, Sessions)."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from mltrail.core.tokens import new_token, token_digest
from mltrail.db.models import User, UserSession

IDLE = timedelta(hours=12)
ABSOLUTE = timedelta(hours=24)
REMEMBER_IDLE = timedelta(days=30)
REMEMBER_ABSOLUTE = timedelta(days=90)
# Writing last_seen_at on every request would turn every read into a write.
TOUCH_INTERVAL = timedelta(minutes=1)


@dataclass(frozen=True)
class NewSession:
    token: str
    expires_at: datetime
    remember: bool


def create_session(
    db: Session,
    user: User,
    *,
    secret: str,
    remember: bool,
    user_agent: str | None,
    ip: str | None,
) -> NewSession:
    token = new_token()
    now = datetime.now(UTC)
    expires_at = now + (REMEMBER_ABSOLUTE if remember else ABSOLUTE)
    db.add(
        UserSession(
            id_hash=token_digest(secret, token),
            user_id=user.id,
            created_at=now,
            last_seen_at=now,
            expires_at=expires_at,
            idle_timeout_seconds=int((REMEMBER_IDLE if remember else IDLE).total_seconds()),
            user_agent=(user_agent or "")[:512] or None,
            ip=ip,
        )
    )
    return NewSession(token=token, expires_at=expires_at, remember=remember)


def resolve_session(db: Session, *, secret: str, token: str) -> tuple[UserSession, User] | None:
    """The live session and active user for a cookie token, or None.

    Expired sessions are deleted on sight; the nightly cleanup catches the rest.
    """
    row = db.execute(
        select(UserSession, User)
        .join(User, User.id == UserSession.user_id)
        .where(UserSession.id_hash == token_digest(secret, token))
    ).one_or_none()
    if row is None:
        return None
    session, user = row
    now = datetime.now(UTC)
    idle_deadline = session.last_seen_at + timedelta(seconds=session.idle_timeout_seconds)
    if not user.is_active or now >= session.expires_at or now >= idle_deadline:
        db.delete(session)
        return None
    if now - session.last_seen_at >= TOUCH_INTERVAL:
        session.last_seen_at = now
    return session, user


def revoke_session(db: Session, *, user_id: int, id_hash: bytes) -> bool:
    result = db.execute(
        delete(UserSession).where(UserSession.user_id == user_id, UserSession.id_hash == id_hash)
    )
    return bool(result.rowcount)  # type: ignore[attr-defined]


def revoke_all_sessions(db: Session, *, user_id: int, keep: bytes | None = None) -> None:
    statement = delete(UserSession).where(UserSession.user_id == user_id)
    if keep is not None:
        statement = statement.where(UserSession.id_hash != keep)
    db.execute(statement)
