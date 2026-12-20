"""add transactional outbox

Revision ID: 1de62710d2db
Revises: 4d962a7fd54d
Create Date: 2026-12-20 22:03:48.176690

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "1de62710d2db"
down_revision: Union[str, Sequence[str], None] = "4d962a7fd54d"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""

    # 1. Create transactional outbox table
    op.create_table(
        "outbox_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("execution_id", sa.Uuid(), nullable=False),
        sa.Column("event_type", sa.String(length=100), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("available_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("dispatched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["execution_id"],
            ["workflow_executions.id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["tenants.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("execution_id"),
    )

    # 2. Create indexes
    op.create_index(
        op.f("ix_outbox_events_status"),
        "outbox_events",
        ["status"],
        unique=False,
    )

    op.create_index(
        op.f("ix_outbox_events_tenant_id"),
        "outbox_events",
        ["tenant_id"],
        unique=False,
    )

    # 3. Enable Row-Level Security
    op.execute(
        "ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY"
    )

    # 4. Force Row-Level Security
    op.execute(
        "ALTER TABLE outbox_events FORCE ROW LEVEL SECURITY"
    )

    # 5. Create tenant isolation policy
    op.execute(
        """
        CREATE POLICY tenant_isolation_outbox_events
        ON outbox_events
        USING (
            tenant_id =
            NULLIF(
                current_setting('app.current_tenant', true),
                ''
            )::uuid
        )
        WITH CHECK (
            tenant_id =
            NULLIF(
                current_setting('app.current_tenant', true),
                ''
            )::uuid
        )
        """
    )


def downgrade() -> None:
    """Downgrade schema."""

    # 1. Remove RLS policy
    op.execute(
        "DROP POLICY IF EXISTS tenant_isolation_outbox_events ON outbox_events"
    )

    # 2. Drop indexes
    op.drop_index(
        op.f("ix_outbox_events_tenant_id"),
        table_name="outbox_events",
    )

    op.drop_index(
        op.f("ix_outbox_events_status"),
        table_name="outbox_events",
    )

    # 3. Drop outbox table
    op.drop_table("outbox_events")