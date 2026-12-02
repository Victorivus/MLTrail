"""Sex and category field sizes for results added by hand.

The positions already have columns (sex_position, category_position); a manual result
also needs how many finished in the runner's sex and category, as the user reported them.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-03
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMNS = ("reported_sex_finishers", "reported_category_finishers")


def upgrade() -> None:
    for column in COLUMNS:
        op.add_column("results", sa.Column(column, sa.Integer()))
        op.create_check_constraint(op.f(f"results_{column}_check"), "results", f"{column} > 0")


def downgrade() -> None:
    for column in COLUMNS:
        op.drop_constraint(op.f(f"results_{column}_check"), "results", type_="check")
        op.drop_column("results", column)
