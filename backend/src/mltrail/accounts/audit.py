from typing import Any

from sqlalchemy.orm import Session

from mltrail.db.models import AuditLog


def record(
    db: Session,
    action: str,
    *,
    user_id: int | None = None,
    ip: str | None = None,
    **details: Any,
) -> None:
    """Append to the audit log. Never pass passwords or tokens in details."""
    db.add(AuditLog(action=action, user_id=user_id, ip=ip, details=details or None))
