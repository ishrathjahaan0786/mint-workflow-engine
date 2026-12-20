from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.core.dependencies import get_current_user

from app.models.user import User

from app.schemas.workflow_graph import (
    WorkflowGraphCreate,
    WorkflowGraphResponse,
)

from app.services.workflow_service import get_workflow
from app.services.graph_service import save_workflow_graph


router = APIRouter(
    prefix="/workflows",
    tags=["Workflow Graph"],
)


@router.put(
    "/{workflow_id}/graph",
    response_model=WorkflowGraphResponse,
)
def update_workflow_graph(
    workflow_id: str,
    data: WorkflowGraphCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):

    import uuid

    workflow = get_workflow(
        db,
        current_user.tenant_id,
        uuid.UUID(workflow_id),
    )

    version = save_workflow_graph(
        db=db,
        workflow=workflow,
        nodes=data.nodes,
        edges=data.edges,
    )

    response = WorkflowGraphResponse(
        version_id=version.id,
        version_number=version.version_number,
        status=version.status,
        graph=version.graph,
    )

    db.commit()

    return response