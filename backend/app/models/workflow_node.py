import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Uuid, String, JSON, DateTime,
    ForeignKey, Integer
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class WorkflowNode(Base):
    __tablename__ = "workflow_nodes"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid, primary_key=True, default=uuid.uuid4
    )

    workflow_version_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("workflow_versions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    node_key: Mapped[str] = mapped_column(String(100), nullable=False)
    node_type: Mapped[str] = mapped_column(String(50), nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)

    config: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)

    position_x: Mapped[int] = mapped_column(Integer, default=0)
    position_y: Mapped[int] = mapped_column(Integer, default=0)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )