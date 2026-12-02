"""Results users add by hand, for races MLTrail doesn't import.

Events, races and results get a `source` (livetrail, or manual for user-made rows) and an
`owner_user_id`. LiveTrail rows keep source 'livetrail' and no owner. User-made rows are
private to their owner and use "manual-<uuid>" codes, so they can never collide with the
LiveTrail keys (code, year) and (event_id, code). Races also get the field size the user
reported, for the rank of a result we have no other finishers of.

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("events", "races", "results")
# Kept in step with mltrail.db.models.MANUAL_CODE_PREFIX.
CODE_NAMESPACE = "(source = 'livetrail') = (code NOT LIKE 'manual-%')"

row_source = postgresql.ENUM("livetrail", "manual", name="row_source", create_type=False)


def upgrade() -> None:
    row_source.create(op.get_bind())
    for table in TABLES:
        # The server default fills every existing row: they all came from LiveTrail.
        op.add_column(
            table, sa.Column("source", row_source, server_default="livetrail", nullable=False)
        )
        op.add_column(
            table,
            sa.Column(
                "owner_user_id",
                sa.BigInteger(),
                sa.ForeignKey("users.id", ondelete="CASCADE", name=f"{table}_owner_user_id_fkey"),
            ),
        )
        op.create_check_constraint(
            op.f(f"{table}_owner_check"), table, "(source = 'livetrail') = (owner_user_id IS NULL)"
        )
        op.create_index(
            f"{table}_owner",
            table,
            ["owner_user_id"],
            postgresql_where=sa.text("owner_user_id IS NOT NULL"),
        )
    op.create_check_constraint(op.f("events_code_namespace_check"), "events", CODE_NAMESPACE)
    op.create_check_constraint(op.f("races_code_namespace_check"), "races", CODE_NAMESPACE)
    op.add_column("races", sa.Column("reported_finishers", sa.Integer()))
    op.create_check_constraint(
        op.f("races_reported_finishers_check"), "races", "reported_finishers > 0"
    )


def downgrade() -> None:
    # User-made rows have no place in the older schema; their claims go with them.
    op.execute("DELETE FROM events WHERE source <> 'livetrail'")
    op.drop_constraint(op.f("races_reported_finishers_check"), "races", type_="check")
    op.drop_column("races", "reported_finishers")
    op.drop_constraint(op.f("races_code_namespace_check"), "races", type_="check")
    op.drop_constraint(op.f("events_code_namespace_check"), "events", type_="check")
    for table in reversed(TABLES):
        op.drop_index(f"{table}_owner", table_name=table)
        op.drop_constraint(op.f(f"{table}_owner_check"), table, type_="check")
        op.drop_column(table, "owner_user_id")
        op.drop_column(table, "source")
    row_source.drop(op.get_bind())
