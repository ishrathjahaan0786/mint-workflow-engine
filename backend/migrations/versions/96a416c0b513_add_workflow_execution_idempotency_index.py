"""add workflow execution idempotency index

Revision ID: 96a416c0b513
Revises: c92e6f31a842
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "96a416c0b513"
down_revision: Union[str, Sequence[str], None] = "c92e6f31a842"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create the idempotency index if it does not already exist."""

    op.execute(
        sa.text("""
            CREATE UNIQUE INDEX IF NOT EXISTS
            uq_workflow_execution_idempotency
            ON public.workflow_executions
            (tenant_id, workflow_id, idempotency_key)
            WHERE idempotency_key IS NOT NULL
        """)
    )


def downgrade() -> None:
    """Remove the idempotency index."""

    op.drop_index(
        "uq_workflow_execution_idempotency",
        table_name="workflow_executions",
        schema="public",
    )