from copy import deepcopy

from fastapi import HTTPException
from sqlalchemy import select, func

from sqlalchemy.orm import Session

from app.models.workflow import Workflow
from app.models.workflow_version import WorkflowVersion
from app.models.workflow_node import WorkflowNode
from app.models.workflow_edge import WorkflowEdge

from app.services.graph_validator import validate_workflow_graph


def lock_workflow(db: Session, workflow_id):
    workflow = db.scalar(
        select(Workflow)
        .where(Workflow.id == workflow_id)
        .with_for_update()
    )

    if workflow is None:
        raise HTTPException(404, "Workflow not found")

    return workflow


def get_latest_version(db: Session, workflow_id):
    return db.scalar(
        select(WorkflowVersion)
        .where(
            WorkflowVersion.workflow_id == workflow_id
        )
        .order_by(
            WorkflowVersion.version_number.desc()
        )
        .limit(1)
    )


def get_next_version_number(db: Session, workflow_id):
    maximum = db.scalar(
        select(func.max(WorkflowVersion.version_number))
        .where(
            WorkflowVersion.workflow_id == workflow_id
        )
    )

    return (maximum or 0) + 1


def load_relational_graph(db: Session, version_id):
    nodes = db.scalars(
        select(WorkflowNode)
        .where(
            WorkflowNode.workflow_version_id == version_id
        )
        .order_by(WorkflowNode.created_at)
    ).all()

    node_id_to_key = {
        node.id: node.node_key
        for node in nodes
    }

    edges = db.scalars(
        select(WorkflowEdge)
        .where(
            WorkflowEdge.workflow_version_id == version_id
        )
    ).all()

    graph_nodes = [
        {
            "node_key": node.node_key,
            "node_type": node.node_type,
            "name": node.name,
            "config": deepcopy(node.config),
            "position_x": node.position_x,
            "position_y": node.position_y,
        }
        for node in nodes
    ]

    graph_edges = [
        {
            "source_node_key": node_id_to_key[edge.source_node_id],
            "target_node_key": node_id_to_key[edge.target_node_id],
            "branch_key": edge.branch_key,
        }
        for edge in edges
    ]

    return graph_nodes, graph_edges


def synchronize_version_graph(db: Session, version):
    nodes, edges = load_relational_graph(db, version.id)

    version.graph = {
        "nodes": nodes,
        "edges": edges,
    }

    db.flush()

    return version.graph


def copy_version_graph(db: Session, source_version, target_version):
    source_nodes = db.scalars(
        select(WorkflowNode)
        .where(
            WorkflowNode.workflow_version_id == source_version.id
        )
        .order_by(WorkflowNode.created_at)
    ).all()

    node_id_map = {}

    for old_node in source_nodes:
        new_node = WorkflowNode(
            workflow_version_id=target_version.id,
            node_key=old_node.node_key,
            node_type=old_node.node_type,
            name=old_node.name,
            config=deepcopy(old_node.config),
            position_x=old_node.position_x,
            position_y=old_node.position_y,
        )

        db.add(new_node)
        db.flush()

        node_id_map[old_node.id] = new_node.id

    source_edges = db.scalars(
        select(WorkflowEdge)
        .where(
            WorkflowEdge.workflow_version_id == source_version.id
        )
    ).all()

    for old_edge in source_edges:
        if (
            old_edge.source_node_id not in node_id_map
            or old_edge.target_node_id not in node_id_map
        ):
            raise HTTPException(
                400,
                "Source graph contains an invalid edge reference",
            )

        db.add(
            WorkflowEdge(
                workflow_version_id=target_version.id,
                source_node_id=node_id_map[old_edge.source_node_id],
                target_node_id=node_id_map[old_edge.target_node_id],
                branch_key=old_edge.branch_key,
            )
        )

    db.flush()

    synchronize_version_graph(db, target_version)


def create_draft_version(db: Session, workflow: Workflow):
    workflow = lock_workflow(db, workflow.id)

    if workflow.status == "archived":
        raise HTTPException(
            409,
            "Cannot create a draft for an archived workflow",
        )

    latest = get_latest_version(db, workflow.id)

    if latest is None:
        raise HTTPException(
            404,
            "No existing workflow version found",
        )

    if latest.status == "draft":
        raise HTTPException(
            409,
            "A draft version already exists",
        )

    version = WorkflowVersion(
        workflow_id=workflow.id,
        version_number=get_next_version_number(db, workflow.id),
        graph=deepcopy(latest.graph),
        status="draft",
    )

    db.add(version)
    db.flush()

    copy_version_graph(db, latest, version)

    return version


def get_version_history(db: Session, workflow_id):
    return db.scalars(
        select(WorkflowVersion)
        .where(
            WorkflowVersion.workflow_id == workflow_id
        )
        .order_by(
            WorkflowVersion.version_number.desc()
        )
    ).all()


def publish_version(db: Session, workflow: Workflow, version):
    workflow = lock_workflow(db, workflow.id)

    version = db.scalar(
        select(WorkflowVersion)
        .where(
            WorkflowVersion.id == version.id,
            WorkflowVersion.workflow_id == workflow.id,
        )
        .with_for_update()
    )

    if version is None:
        raise HTTPException(404, "Version not found")

    if workflow.status == "archived":
        raise HTTPException(
            409,
            "Cannot publish an archived workflow",
        )

    if version.status != "draft":
        raise HTTPException(
            409,
            "Only draft versions can be published",
        )

    # Load relational records and synchronize JSON.
    graph = synchronize_version_graph(db, version)

    # Run the same complete validation used by the graph API.
    validate_workflow_graph(
        graph["nodes"],
        graph["edges"],
    )

    previous_versions = db.scalars(
        select(WorkflowVersion)
        .where(
            WorkflowVersion.workflow_id == workflow.id,
            WorkflowVersion.status == "published",
        )
        .with_for_update()
    ).all()

    for previous in previous_versions:
        previous.status = "superseded"

    version.status = "published"
    workflow.status = "published"

    db.flush()

    return version


def rollback_version(db: Session, workflow: Workflow, target_version):
    workflow = lock_workflow(db, workflow.id)

    target_version = db.scalar(
        select(WorkflowVersion)
        .where(
            WorkflowVersion.id == target_version.id,
            WorkflowVersion.workflow_id == workflow.id,
        )
    )

    if target_version is None:
        raise HTTPException(404, "Version not found")

    if target_version.status not in {"published", "superseded"}:
        raise HTTPException(
            400,
            "Only previously published versions can be restored",
        )

    if workflow.status == "archived":
        raise HTTPException(
            409,
            "Cannot rollback an archived workflow",
        )

    latest = get_latest_version(db, workflow.id)

    if latest and latest.status == "draft":
        raise HTTPException(
            409,
            "An existing draft must be published or resolved first",
        )

    new_version = WorkflowVersion(
        workflow_id=workflow.id,
        version_number=get_next_version_number(db, workflow.id),
        graph=deepcopy(target_version.graph),
        status="draft",
    )

    db.add(new_version)
    db.flush()

    copy_version_graph(db, target_version, new_version)

    return new_version