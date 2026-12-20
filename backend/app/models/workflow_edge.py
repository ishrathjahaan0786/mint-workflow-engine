import uuid

from sqlalchemy import Uuid, String, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class WorkflowEdge(Base):
    __tablename__ = "workflow_edges"

    __table_args__ = (
        UniqueConstraint(
            "workflow_version_id",
            "source_node_id",
            "target_node_id",
            "branch_key",
            name="uq_workflow_edge_connection",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid, primary_key=True, default=uuid.uuid4
    )

    workflow_version_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("workflow_versions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    source_node_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("workflow_nodes.id", ondelete="CASCADE"),
        nullable=False,
    )

    target_node_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("workflow_nodes.id", ondelete="CASCADE"),
        nullable=False,
    )

    branch_key: Mapped[str] = mapped_column(
        String(50), default="default", nullable=False
    )
    