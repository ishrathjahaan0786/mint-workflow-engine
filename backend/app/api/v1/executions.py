import uuid

from fastapi import (
    APIRouter,
    Depends,
    Header,
    HTTPException,
    Query,
    status,
)
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.database import get_db, set_tenant_context
from app.core.dependencies import get_current_user

from app.schemas.execution import (
    ExecutionCreate,
    ExecutionResponse,
    ExecutionDetailResponse,
    NodeExecutionResponse,
)

from app.models.workflow import Workflow
from app.models.workflow_execution import WorkflowExecution
from app.models.node_execution import NodeExecution

from app.services.workflow_service import get_workflow
from app.services.execution_service import start_execution


router = APIRouter(prefix="/workflows", tags=["Executions"])


# 1. Execute a published workflow
@router.post(
    "/{workflow_id}/execute",
    response_model=ExecutionResponse,
)
def execute_workflow(
    workflow_id: uuid.UUID,
    request: ExecutionCreate,
    idempotency_key: str | None = Header(
        default=None,
        alias="Idempotency-Key",
        max_length=255,
    ),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    if idempotency_key is not None:
        idempotency_key = idempotency_key.strip()

        if not idempotency_key:
            raise HTTPException(400, "Idempotency-Key cannot be empty")

    try:
        workflow = get_workflow(
            db,
            current_user.tenant_id,
            workflow_id,
        )

        if workflow is None:
            raise HTTPException(404, "Workflow not found")

        if workflow.status != "published":
            raise HTTPException(
                400,
                "Only published workflows can be executed",
            )

        execution = start_execution(
            db=db,
            workflow=workflow,
            payload=request.payload,
            idempotency_key=idempotency_key,
        )

        db.commit()

        set_tenant_context(db, current_user.tenant_id)
        db.refresh(execution)

        return execution

    except HTTPException:
        db.rollback()
        raise

    except Exception:
        db.rollback()
        raise HTTPException(500, "Unable to execute workflow")


# 2. Get execution history for a workflow
@router.get(
    "/{workflow_id}/executions",
    response_model=list[ExecutionResponse],
)
def get_execution_history(
    workflow_id: uuid.UUID,
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=100),
    execution_status: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    workflow = get_workflow(
        db,
        current_user.tenant_id,
        workflow_id,
    )

    if workflow is None:
        raise HTTPException(404, "Workflow not found")

    query = select(WorkflowExecution).where(
        WorkflowExecution.workflow_id == workflow_id,
        WorkflowExecution.tenant_id == current_user.tenant_id,
    )

    if execution_status:
        query = query.where(
            WorkflowExecution.status == execution_status
        )

    query = (
        query
        .order_by(WorkflowExecution.created_at.desc())
        .offset(skip)
        .limit(limit)
    )

    return db.execute(query).scalars().all()


# 3. Get individual execution details
@router.get(
    "/{workflow_id}/executions/{execution_id}",
    response_model=ExecutionDetailResponse,
)
def get_execution_details(
    workflow_id: uuid.UUID,
    execution_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    execution = db.execute(
        select(WorkflowExecution).where(
            WorkflowExecution.id == execution_id,
            WorkflowExecution.workflow_id == workflow_id,
            WorkflowExecution.tenant_id == current_user.tenant_id,
        )
    ).scalar_one_or_none()

    if execution is None:
        raise HTTPException(404, "Execution not found")

    nodes = db.execute(
        select(NodeExecution)
        .where(NodeExecution.execution_id == execution.id)
        .order_by(NodeExecution.created_at.asc())
    ).scalars().all()

    return {
        "id": execution.id,
        "workflow_id": execution.workflow_id,
        "status": execution.status,
        "error_message": execution.error_message,
        "started_at": execution.started_at,
        "completed_at": execution.completed_at,
        "trigger_payload": execution.trigger_payload,
        "execution_context": execution.execution_context,
        "node_executions": nodes,
    }


# 4. Get node-level execution results
@router.get(
    "/{workflow_id}/executions/{execution_id}/nodes",
    response_model=list[NodeExecutionResponse],
)
def get_node_execution_history(
    workflow_id: uuid.UUID,
    execution_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    execution = db.execute(
        select(WorkflowExecution).where(
            WorkflowExecution.id == execution_id,
            WorkflowExecution.workflow_id == workflow_id,
            WorkflowExecution.tenant_id == current_user.tenant_id,
        )
    ).scalar_one_or_none()

    if execution is None:
        raise HTTPException(404, "Execution not found")

    return db.execute(
        select(NodeExecution)
        .where(NodeExecution.execution_id == execution_id)
        .order_by(NodeExecution.created_at.asc())
    ).scalars().all()