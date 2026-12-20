from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user
from app.db.database import get_db

from app.models.user import User

from app.schemas.ai_workflow import (
    AIWorkflowGenerateRequest,
    AIWorkflowGenerateResponse,
)

from app.services.workflow_service import get_workflow

from app.services.ai_workflow_service import (
    generate_workflow_graph,
)


router = APIRouter(
    prefix="/workflows",
    tags=["AI Workflow Generation"],
)


@router.post(
    "/{workflow_id}/ai-generate",
    response_model=AIWorkflowGenerateResponse,
)
def generate_ai_workflow(
    workflow_id: str,
    data: AIWorkflowGenerateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    import uuid

    try:
        workflow_uuid = uuid.UUID(workflow_id)
    except ValueError:
        from fastapi import HTTPException

        raise HTTPException(
            status_code=400,
            detail="Invalid workflow ID",
        )

    workflow = get_workflow(
        db=db,
        tenant_id=current_user.tenant_id,
        workflow_id=workflow_uuid,
    )

    if workflow.status == "archived":
        from fastapi import HTTPException

        raise HTTPException(
            status_code=409,
            detail="Cannot generate a graph for an archived workflow",
        )

    result = generate_workflow_graph(
        db=db,
        workflow=workflow,
        description=data.description,
    )

    if result["success"]:
        db.commit()

    return result