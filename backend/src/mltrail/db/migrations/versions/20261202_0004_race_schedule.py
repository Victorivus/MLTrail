"""LiveTrail's race schedule: planned start and whether timing was launched.

Lets the catalog sync re-import a race once it has been run, instead of keeping the empty
copy captured when LiveTrail first listed the edition.

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("races", sa.Column("planned_start_at", sa.DateTime(timezone=True)))
    op.add_column("races", sa.Column("launched", sa.Boolean()))


def downgrade() -> None:
    op.drop_column("races", "launched")
    op.drop_column("races", "planned_start_at")
