"""Credential checks with brute-force limits (docs/refactor/07-security.md)."""

import math
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from mltrail.accounts import audit
from mltrail.core.passwords import verify_password
from mltrail.db.models import AuditLog, User

WINDOW = timedelta(minutes=15)
MAX_FAILURES_PER_USER_AND_IP = 5
MAX_FAILURES_PER_IP = 50


@dataclass(frozen=True)
class RateLimited:
    retry_after_seconds: int


def _failures(db: Session, ip: str | None, username: str | None) -> tuple[int, datetime | None]:
    statement = select(func.count(), func.min(AuditLog.at)).where(
        AuditLog.action == "login.failure",
        AuditLog.at > func.now() - WINDOW,
        AuditLog.ip == ip,
    )
    if username is not None:
        statement = statement.where(AuditLog.details["username"].astext == username)
    count, oldest = db.execute(statement).one()
    return count, oldest


def check_rate_limit(db: Session, *, ip: str | None, username: str) -> RateLimited | None:
    """No permanent lockout (it would let anyone lock an account): limits expire on their own."""
    for limit, scope in (
        (MAX_FAILURES_PER_USER_AND_IP, username.lower()),
        (MAX_FAILURES_PER_IP, None),
    ):
        count, oldest = _failures(db, ip, scope)
        if count >= limit and oldest is not None:
            wait = (oldest + WINDOW - datetime.now(UTC)).total_seconds()
            return RateLimited(retry_after_seconds=max(1, math.ceil(wait)))
    return None


def authenticate(db: Session, *, username: str, password: str, ip: str | None) -> User | None:
    """The active user for these credentials, or None. Audits every attempt."""
    user = db.scalar(select(User).where(User.username == username, User.is_active))
    valid, new_hash = verify_password(password, user.password_hash if user else None)
    if user is None or not valid:
        audit.record(db, "login.failure", ip=ip, username=username.lower())
        return None
    if new_hash is not None:
        user.password_hash = new_hash  # legacy bcrypt → argon2id, or stronger parameters
    user.last_login_at = datetime.now(UTC)
    audit.record(db, "login.success", user_id=user.id, ip=ip)
    return user
