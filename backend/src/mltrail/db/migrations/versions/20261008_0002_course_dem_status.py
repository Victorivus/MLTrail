"""Courses get a DEM status: elevations come from a background job when tiles aren't cached.

Revision ID: 0002
Revises: 0001
Create Date: 2026-10-08
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "courses",
        sa.Column("dem_status", sa.Text(), server_default="pending", nullable=False),
    )
    op.create_index(
        "courses_dem_pending",
        "courses",
        ["created_at"],
        postgresql_where=sa.text("dem_status = 'pending'"),
    )


def downgrade() -> None:
    op.drop_index("courses_dem_pending", table_name="courses")
    op.drop_column("courses", "dem_status")
