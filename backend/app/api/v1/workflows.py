from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user
from app.db.database import get_db
from app.models.user import User
from app.schemas.workflow import (
    WorkflowCreate,
    WorkflowUpdate,
    WorkflowResponse,
)
from app.services.workflow_service import (
    create_workflow,
    get_workflow,
    list_workflows,
    update_workflow,
    archive_workflow,
    duplicate_workflow,
)

router = APIRouter(prefix="/workflows", tags=["Workflows"])


@router.post(
    "",
    response_model=WorkflowResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_new_workflow(
    data: WorkflowCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = create_workflow(
        db=db,
        tenant_id=current_user.tenant_id,
        user_id=current_user.id,
        name=data.name,
        description=data.description,
        trigger_type=data.trigger_type,
    )

    response = WorkflowResponse.model_validate(workflow)

    db.commit()

    return response


@router.get("", response_model=list[WorkflowResponse])
def get_all_workflows(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflows = list_workflows(db, current_user.tenant_id)
    return workflows


@router.get("/{workflow_id}", response_model=WorkflowResponse)
def get_workflow_details(
    workflow_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    import uuid

    workflow = get_workflow(
        db,
        current_user.tenant_id,
        uuid.UUID(workflow_id),
    )

    return workflow


@router.patch("/{workflow_id}", response_model=WorkflowResponse)
def update_existing_workflow(
    workflow_id: str,
    data: WorkflowUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    import uuid

    workflow = get_workflow(
        db,
        current_user.tenant_id,
        uuid.UUID(workflow_id),
    )

    workflow = update_workflow(
        db,
        workflow,
        data.model_dump(exclude_unset=True),
    )

    response = WorkflowResponse.model_validate(workflow)
    db.commit()

    return response


@router.patch("/{workflow_id}/archive", response_model=WorkflowResponse)
def archive_existing_workflow(
    workflow_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    import uuid

    workflow = get_workflow(
        db,
        current_user.tenant_id,
        uuid.UUID(workflow_id),
    )

    workflow = archive_workflow(db, workflow)

    response = WorkflowResponse.model_validate(workflow)
    db.commit()

    return response


@router.post(
    "/{workflow_id}/duplicate",
    response_model=WorkflowResponse,
    status_code=status.HTTP_201_CREATED,
)
def duplicate_existing_workflow(
    workflow_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    import uuid

    original = get_workflow(
        db,
        current_user.tenant_id,
        uuid.UUID(workflow_id),
    )

    duplicate = duplicate_workflow(db, original)

    response = WorkflowResponse.model_validate(duplicate)
    db.commit()

    return response


@router.delete("/{workflow_id}", response_model=WorkflowResponse)
def delete_existing_workflow(
    workflow_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Safe soft-delete: archives the workflow so execution history
    and audit logs are preserved and never cascade-deleted.
    """
    import uuid

    workflow = get_workflow(
        db,
        current_user.tenant_id,
        uuid.UUID(workflow_id),
    )

    workflow = archive_workflow(db, workflow)

    response = WorkflowResponse.model_validate(workflow)
    db.commit()

    return response