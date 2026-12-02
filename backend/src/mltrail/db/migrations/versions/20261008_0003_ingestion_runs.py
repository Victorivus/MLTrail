"""LiveTrail ingestion runs: the worker's ingestion queue and the admin page's history.

Revision ID: 0003
Revises: 0002
Create Date: 2026-10-08
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

IN_FLIGHT = "status IN ('queued', 'running')"


def upgrade() -> None:
    jsonb = postgresql.JSONB(astext_type=sa.Text())
    op.create_table(
        "ingestion_runs",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column(
            "kind",
            sa.Enum("sync_catalog", "import_race", "backfill_categories", name="ingestion_kind"),
            nullable=False,
        ),
        sa.Column("params", jsonb, server_default=sa.text("'{}'::jsonb"), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "queued", "running", "succeeded", "failed", "cancelled", name="ingestion_status"
            ),
            server_default="queued",
            nullable=False,
        ),
        sa.Column("progress", sa.REAL(), nullable=True),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("counters", jsonb, server_default=sa.text("'{}'::jsonb"), nullable=False),
        sa.Column("errors", jsonb, server_default=sa.text("'[]'::jsonb"), nullable=False),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("result", jsonb, nullable=True),
        sa.Column("state", jsonb, nullable=True),
        sa.Column(
            "cancel_requested", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
        sa.Column("attempts", sa.SmallInteger(), server_default=sa.text("0"), nullable=False),
        sa.Column("created_by", sa.BigInteger(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("ingestion_runs_created_by_fkey"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("ingestion_runs_pkey")),
    )
    op.create_index(
        "ingestion_runs_queue",
        "ingestion_runs",
        ["created_at"],
        postgresql_where=sa.text("status = 'queued'"),
    )
    op.create_index(
        "ingestion_runs_one_running",
        "ingestion_runs",
        [sa.literal_column("(true)")],
        unique=True,
        postgresql_where=sa.text("status = 'running'"),
    )
    op.create_index(
        "ingestion_runs_one_inflight",
        "ingestion_runs",
        ["kind", "params"],
        unique=True,
        postgresql_where=sa.text(IN_FLIGHT),
    )
    op.create_index(
        "ingestion_runs_created", "ingestion_runs", [sa.literal_column("created_at DESC")]
    )
    op.create_index("ingestion_runs_user_created", "ingestion_runs", ["created_by", "created_at"])


def downgrade() -> None:
    op.drop_index("ingestion_runs_user_created", table_name="ingestion_runs")
    op.drop_index("ingestion_runs_created", table_name="ingestion_runs")
    op.drop_index("ingestion_runs_one_inflight", table_name="ingestion_runs")
    op.drop_index("ingestion_runs_one_running", table_name="ingestion_runs")
    op.drop_index("ingestion_runs_queue", table_name="ingestion_runs")
    op.drop_table("ingestion_runs")
    op.execute("DROP TYPE ingestion_status")
    op.execute("DROP TYPE ingestion_kind")
