import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.database import get_db, set_tenant_context
from app.core.dependencies import get_current_user

from app.schemas.task import (
    TaskResponse,
    TaskDecision,
    TaskReassignment,
)

from app.services.task_service import (
    get_my_tasks,
    get_task,
    decide_task,
    reassign_task,
)


router = APIRouter(
    prefix="/tasks",
    tags=["Tasks"],
)


@router.get(
    "/my",
    response_model=list[TaskResponse],
)
def list_my_tasks(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return get_my_tasks(
        db=db,
        tenant_id=current_user.tenant_id,
        user_id=current_user.id,
    )


@router.get(
    "/{task_id}",
    response_model=TaskResponse,
)
def retrieve_task(
    task_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return get_task(
        db=db,
        tenant_id=current_user.tenant_id,
        task_id=task_id,
        user_id=current_user.id,
        user_role=current_user.role,
    )


def process_task(
    task_id: uuid.UUID,
    request: TaskDecision,
    decision: str,
    db: Session,
    current_user,
):
    try:
        task = decide_task(
            db=db,
            tenant_id=current_user.tenant_id,
            task_id=task_id,
            user_id=current_user.id,
            user_role=current_user.role,
            response_data=request.response_data,
            decision=decision,
        )

        db.commit()

        set_tenant_context(
            db,
            current_user.tenant_id,
        )

        db.refresh(task)

        return task

    except HTTPException:
        db.rollback()
        raise

    except Exception:
        db.rollback()

        raise HTTPException(
            status_code=500,
            detail="Unable to process task",
        )


@router.post(
    "/{task_id}/complete",
    response_model=TaskResponse,
)
def complete_task(
    task_id: uuid.UUID,
    request: TaskDecision,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return process_task(
        task_id=task_id,
        request=request,
        decision="completed",
        db=db,
        current_user=current_user,
    )


@router.post(
    "/{task_id}/reject",
    response_model=TaskResponse,
)
def reject_task(
    task_id: uuid.UUID,
    request: TaskDecision,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return process_task(
        task_id=task_id,
        request=request,
        decision="rejected",
        db=db,
        current_user=current_user,
    )


@router.post(
    "/{task_id}/reassign",
    response_model=TaskResponse,
)
def reassign_existing_task(
    task_id: uuid.UUID,
    request: TaskReassignment,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    try:
        task = reassign_task(
            db=db,
            tenant_id=current_user.tenant_id,
            task_id=task_id,
            new_user_id=request.assigned_to,
            user_role=current_user.role,
            actor_id=current_user.id,
        )

        db.commit()

        set_tenant_context(
            db,
            current_user.tenant_id,
        )

        db.refresh(task)

        return task

    except HTTPException:
        db.rollback()
        raise

    except Exception:
        db.rollback()

        raise HTTPException(
            status_code=500,
            detail="Unable to reassign task",
        )