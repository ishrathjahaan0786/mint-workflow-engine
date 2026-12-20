import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.core.dependencies import get_current_user

from app.models.user import User
from app.models.workflow_version import WorkflowVersion

from app.services.workflow_service import get_workflow

from app.services.version_service import (
    create_draft_version,
    get_version_history,
    load_relational_graph,
    publish_version,
    rollback_version,
)

from app.schemas.workflow_graph import WorkflowGraphResponse


router = APIRouter(
    prefix="/workflows",
    tags=["Workflow Versions"],
)


@router.post("/{workflow_id}/versions/draft")
def create_new_draft(
    workflow_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_workflow(
        db, current_user.tenant_id, workflow_id
    )

    version = create_draft_version(db, workflow)

    result = {
        "version_id": str(version.id),
        "version_number": version.version_number,
        "status": version.status,
    }

    db.commit()
    return result


@router.get("/{workflow_id}/versions")
def list_versions(
    workflow_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_workflow(
        db, current_user.tenant_id, workflow_id
    )

    versions = get_version_history(db, workflow.id)

    return [
        {
            "id": str(version.id),
            "version_number": version.version_number,
            "status": version.status,
            "created_at": version.created_at,
        }
        for version in versions
    ]


@router.get(
    "/{workflow_id}/versions/{version_id}/graph",
    response_model=WorkflowGraphResponse,
)
def get_workflow_version_graph(
    workflow_id: uuid.UUID,
    version_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_workflow(
        db, current_user.tenant_id, workflow_id
    )

    version = db.execute(
        select(WorkflowVersion).where(
            WorkflowVersion.id == version_id,
            WorkflowVersion.workflow_id == workflow.id,
        )
    ).scalar_one_or_none()

    if version is None:
        raise HTTPException(404, "Version not found")

    nodes, edges = load_relational_graph(db, version.id)

    return WorkflowGraphResponse(
        version_id=version.id,
        version_number=version.version_number,
        status=version.status,
        graph={
            "nodes": nodes,
            "edges": edges,
        },
    )


@router.post("/{workflow_id}/versions/{version_id}/publish")
def publish_workflow_version(
    workflow_id: uuid.UUID,
    version_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_workflow(
        db, current_user.tenant_id, workflow_id
    )

    version = db.execute(
        select(WorkflowVersion).where(
            WorkflowVersion.id == version_id,
            WorkflowVersion.workflow_id == workflow.id,
        )
    ).scalar_one_or_none()

    if version is None:
        raise HTTPException(404, "Version not found")

    published = publish_version(db, workflow, version)

    result = {
        "version_id": str(published.id),
        "version_number": published.version_number,
        "status": published.status,
    }

    db.commit()
    return result


@router.post("/{workflow_id}/versions/{version_id}/rollback")
def rollback_workflow_version(
    workflow_id: uuid.UUID,
    version_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_workflow(
        db, current_user.tenant_id, workflow_id
    )

    target = db.execute(
        select(WorkflowVersion).where(
            WorkflowVersion.id == version_id,
            WorkflowVersion.workflow_id == workflow.id,
        )
    ).scalar_one_or_none()

    if target is None:
        raise HTTPException(404, "Version not found")

    version = rollback_version(db, workflow, target)

    result = {
        "version_id": str(version.id),
        "version_number": version.version_number,
        "status": version.status,
    }

    db.commit()
    return result