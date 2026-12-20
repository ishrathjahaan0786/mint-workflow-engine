import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Uuid, String, ForeignKey, DateTime, JSON, Text
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class WorkflowExecution(Base):
    __tablename__ = "workflow_executions"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid, primary_key=True, default=uuid.uuid4
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False, index=True
    )

    workflow_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workflows.id", ondelete="CASCADE"),
        nullable=False, index=True
    )

    workflow_version_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workflow_versions.id"),
        nullable=False
    )

    status: Mapped[str] = mapped_column(
        String(30), default="queued", nullable=False, index=True
    )

    trigger_payload: Mapped[dict] = mapped_column(
        JSON, nullable=False, default=dict
    )

    execution_context: Mapped[dict] = mapped_column(
        JSON, nullable=False, default=dict
    )

    idempotency_key: Mapped[str | None] = mapped_column(
        String(255), nullable=True
    )

    error_message: Mapped[str | None] = mapped_column(
        Text, nullable=True
    )

    started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False
    )