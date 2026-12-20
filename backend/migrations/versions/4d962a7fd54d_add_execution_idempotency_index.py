"""add execution idempotency index

Revision ID: 4d962a7fd54d
Revises: a237c6e3eb9c
Create Date: 2026-12-20 21:27:10.877824

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '4d962a7fd54d'
down_revision: Union[str, Sequence[str], None] = 'a237c6e3eb9c'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade():
    op.create_index(
        "uq_workflow_execution_idempotency",
        "workflow_executions",
        ["tenant_id", "workflow_id", "idempotency_key"],
        unique=True,
        postgresql_where=sa.text("idempotency_key IS NOT NULL"),
    )


def downgrade():
    op.drop_index(
        "uq_workflow_execution_idempotency",
        table_name="workflow_executions",
    )
