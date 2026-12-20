import uuid
from copy import deepcopy

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.workflow import Workflow
from app.models.workflow_version import WorkflowVersion

from app.services.version_service import copy_version_graph


def create_workflow(
    db: Session,
    tenant_id: uuid.UUID,
    user_id: uuid.UUID,
    name: str,
    description: str | None,
    trigger_type: str,
):
    workflow = Workflow(
        tenant_id=tenant_id,
        name=name,
        description=description,
        trigger_type=trigger_type,
        status="draft",
        created_by=user_id,
    )

    db.add(workflow)
    db.flush()

    initial_version = WorkflowVersion(
        workflow_id=workflow.id,
        version_number=1,
        graph={"nodes": [], "edges": []},
        status="draft",
    )

    db.add(initial_version)
    db.flush()

    return workflow


def get_workflow(
    db: Session,
    tenant_id: uuid.UUID,
    workflow_id: uuid.UUID,
):
    workflow = db.scalar(
        select(Workflow).where(
            Workflow.id == workflow_id,
            Workflow.tenant_id == tenant_id,
        )
    )

    if workflow is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workflow not found",
        )

    return workflow


def list_workflows(
    db: Session,
    tenant_id: uuid.UUID,
):
    return db.scalars(
        select(Workflow)
        .where(
            Workflow.tenant_id == tenant_id
        )
        .order_by(
            Workflow.created_at.desc()
        )
    ).all()


def update_workflow(
    db: Session,
    workflow: Workflow,
    updates: dict,
):
    workflow = db.scalar(
        select(Workflow)
        .where(Workflow.id == workflow.id)
        .with_for_update()
    )

    if workflow is None:
        raise HTTPException(404, "Workflow not found")

    if workflow.status == "archived":
        raise HTTPException(
            409,
            "Archived workflows cannot be updated",
        )

    allowed_fields = {
        "name",
        "description",
    }

    for field, value in updates.items():
        if field not in allowed_fields:
            continue

        setattr(workflow, field, value)

    db.flush()

    return workflow


def archive_workflow(
    db: Session,
    workflow: Workflow,
):
    workflow = db.scalar(
        select(Workflow)
        .where(Workflow.id == workflow.id)
        .with_for_update()
    )

    if workflow is None:
        raise HTTPException(404, "Workflow not found")

    if workflow.status == "archived":
        return workflow

    workflow.status = "archived"

    db.flush()

    return workflow


def duplicate_workflow(
    db: Session,
    workflow: Workflow,
):
    workflow = db.scalar(
        select(Workflow)
        .where(Workflow.id == workflow.id)
        .with_for_update()
    )

    if workflow is None:
        raise HTTPException(404, "Workflow not found")

    latest_version = db.scalar(
        select(WorkflowVersion)
        .where(
            WorkflowVersion.workflow_id == workflow.id
        )
        .order_by(
            WorkflowVersion.version_number.desc()
        )
        .limit(1)
    )

    duplicate = Workflow(
        tenant_id=workflow.tenant_id,
        name=f"{workflow.name} (Copy)",
        description=workflow.description,
        trigger_type=workflow.trigger_type,
        status="draft",
        created_by=workflow.created_by,
    )

    db.add(duplicate)
    db.flush()

    copied_version = WorkflowVersion(
        workflow_id=duplicate.id,
        version_number=1,
        graph=(
            deepcopy(latest_version.graph)
            if latest_version
            else {"nodes": [], "edges": []}
        ),
        status="draft",
    )

    db.add(copied_version)
    db.flush()

    if latest_version is not None:
        copy_version_graph(
            db,
            latest_version,
            copied_version,
        )

    return duplicate