from fastapi import HTTPException
from sqlalchemy import select, delete
from sqlalchemy.orm import Session

from app.models.workflow import Workflow
from app.models.workflow_version import WorkflowVersion
from app.models.workflow_node import WorkflowNode
from app.models.workflow_edge import WorkflowEdge

from app.services.graph_validator import validate_workflow_graph


def save_workflow_graph(
    db: Session,
    workflow: Workflow,
    nodes,
    edges,
):

    validate_workflow_graph(nodes, edges)

    version = db.execute(
        select(WorkflowVersion)
        .where(
            WorkflowVersion.workflow_id == workflow.id,
            WorkflowVersion.status == "draft",
        )
        .order_by(WorkflowVersion.version_number.desc())
        .limit(1)
    ).scalar_one_or_none()

    if version is None:
        raise HTTPException(
            status_code=404,
            detail="No editable draft version found",
        )

    # Remove existing relational graph records.
    db.execute(
        delete(WorkflowEdge).where(
            WorkflowEdge.workflow_version_id == version.id
        )
    )

    db.execute(
        delete(WorkflowNode).where(
            WorkflowNode.workflow_version_id == version.id
        )
    )

    # Create new nodes.
    node_records = {}

    for node in nodes:
        record = WorkflowNode(
            workflow_version_id=version.id,
            node_key=node.node_key,
            node_type=node.node_type,
            name=node.name,
            config=node.config,
            position_x=node.position_x,
            position_y=node.position_y,
        )

        db.add(record)
        node_records[node.node_key] = record

    db.flush()

    # Create edges using the generated database IDs.
    for edge in edges:
        db.add(
            WorkflowEdge(
                workflow_version_id=version.id,
                source_node_id=node_records[
                    edge.source_node_key
                ].id,
                target_node_id=node_records[
                    edge.target_node_key
                ].id,
                branch_key=edge.branch_key,
            )
        )

    # Keep JSON graph synchronized with relational records.
    version.graph = {
        "nodes": [
            node.model_dump()
            for node in nodes
        ],
        "edges": [
            edge.model_dump()
            for edge in edges
        ],
    }

    db.flush()

    return version