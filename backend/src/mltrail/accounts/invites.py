"""Accounts are created by invite only (docs/refactor/07-security.md)."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from mltrail.core.passwords import hash_password
from mltrail.core.tokens import new_token, token_digest
from mltrail.db.models import Invite, User
from mltrail.domain.exceptions import Conflict, NotFound

VALIDITY = timedelta(hours=72)


@dataclass(frozen=True)
class NewInvite:
    token: str
    expires_at: datetime


def create_invite(db: Session, *, secret: str, email: str, created_by: int) -> NewInvite:
    token = new_token()
    expires_at = datetime.now(UTC) + VALIDITY
    db.add(
        Invite(
            token_hash=token_digest(secret, token),
            email=email,
            created_by=created_by,
            expires_at=expires_at,
        )
    )
    return NewInvite(token=token, expires_at=expires_at)


def accept_invite(db: Session, *, secret: str, token: str, username: str, password: str) -> User:
    invite = db.scalar(
        select(Invite)
        .where(
            Invite.token_hash == token_digest(secret, token),
            Invite.used_at.is_(None),
            Invite.expires_at > datetime.now(UTC),
        )
        .with_for_update()
    )
    if invite is None:
        raise NotFound("This invite link is invalid, expired or already used.")
    if db.scalar(select(User.id).where(User.username == username)) is not None:
        raise Conflict("That username is taken.")
    if db.scalar(select(User.id).where(User.email == invite.email)) is not None:
        raise Conflict("An account already exists for this invite's email address.")
    user = User(username=username, email=invite.email, password_hash=hash_password(password))
    db.add(user)
    invite.used_at = datetime.now(UTC)
    db.flush()
    return user
