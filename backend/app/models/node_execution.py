import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Uuid, String, ForeignKey, DateTime, JSON, Text, Integer
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class NodeExecution(Base):
    __tablename__ = "node_executions"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid, primary_key=True, default=uuid.uuid4
    )

    execution_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("workflow_executions.id", ondelete="CASCADE"),
        nullable=False,
        index=True
    )

    node_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("workflow_nodes.id"),
        nullable=False
    )

    status: Mapped[str] = mapped_column(
        String(30), default="pending", nullable=False
    )

    input_data: Mapped[dict] = mapped_column(
        JSON, nullable=False, default=dict
    )

    output_data: Mapped[dict] = mapped_column(
        JSON, nullable=False, default=dict
    )

    error_message: Mapped[str | None] = mapped_column(
        Text, nullable=True
    )

    attempt_number: Mapped[int] = mapped_column(
        Integer, default=1, nullable=False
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