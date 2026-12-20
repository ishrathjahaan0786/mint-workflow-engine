import uuid
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models.task import Task
from app.models.user import User
from app.models.workflow_execution import WorkflowExecution

from app.services.execution_service import resume_after_task
from app.services.audit_service import create_audit_log


def get_my_tasks(db, tenant_id, user_id):
    return db.scalars(
        select(Task)
        .where(
            Task.tenant_id == tenant_id,
            Task.assigned_to == user_id,
        )
        .order_by(Task.created_at.desc())
    ).all()


def get_task(db, tenant_id, task_id, user_id, user_role):
    task = db.scalar(
        select(Task).where(
            Task.id == task_id,
            Task.tenant_id == tenant_id,
        )
    )

    if task is None:
        raise HTTPException(404, "Task not found")

    if task.assigned_to != user_id and user_role != "admin":
        raise HTTPException(403, "Not authorized to access this task")

    return task


def validate_task_response(task, response_data):
    if not isinstance(response_data, dict):
        raise HTTPException(400, "Task response must be an object")

    schema = task.form_data or {}
    fields = schema.get("fields", [])

    if not isinstance(fields, list):
        raise HTTPException(400, "Invalid task form configuration")

    allowed_fields = {
        field.get("name")
        for field in fields
        if isinstance(field, dict)
    }

    if allowed_fields:
        unknown = set(response_data) - allowed_fields

        if unknown:
            raise HTTPException(
                400,
                f"Unknown response fields: {', '.join(sorted(unknown))}",
            )

    for field in fields:
        if not isinstance(field, dict):
            continue

        name = field.get("name")

        if not name:
            continue

        value = response_data.get(name)

        if field.get("required") and (
            value is None or value == ""
        ):
            raise HTTPException(
                400,
                f"Field '{name}' is required",
            )

        field_type = field.get("type")

        if value is None:
            continue

        valid = True

        if field_type == "string":
            valid = isinstance(value, str)
        elif field_type == "number":
            valid = (
                isinstance(value, (int, float))
                and not isinstance(value, bool)
            )
        elif field_type == "boolean":
            valid = isinstance(value, bool)
        elif field_type == "array":
            valid = isinstance(value, list)
        elif field_type == "object":
            valid = isinstance(value, dict)

        if not valid:
            raise HTTPException(
                400,
                f"Invalid value type for field '{name}'",
            )

        options = field.get("options")

        if options is not None and value not in options:
            raise HTTPException(
                400,
                f"Invalid option for field '{name}'",
            )


def reassign_task(
    db,
    tenant_id,
    task_id,
    new_user_id,
    user_role,
    actor_id=None,
):
    if user_role != "admin":
        raise HTTPException(
            403,
            "Only tenant admins can reassign tasks",
        )

    task = db.scalar(
        select(Task)
        .where(
            Task.id == task_id,
            Task.tenant_id == tenant_id,
        )
        .with_for_update()
    )

    if task is None:
        raise HTTPException(404, "Task not found")

    if task.status != "pending":
        raise HTTPException(
            409,
            "Only pending tasks can be reassigned",
        )

    target_user = db.scalar(
        select(User).where(
            User.id == new_user_id,
            User.tenant_id == tenant_id,
            User.is_active.is_(True),
        )
    )

    if target_user is None:
        raise HTTPException(
            400,
            "Target user does not exist, is inactive, or belongs to another tenant",
        )

    previous_assignee = task.assigned_to
    task.assigned_to = new_user_id

    create_audit_log(
        db=db,
        tenant_id=tenant_id,
        user_id=actor_id,
        action="task.reassigned",
        resource_type="task",
        resource_id=str(task.id),
        details={
            "previous_assignee": (
                str(previous_assignee)
                if previous_assignee else None
            ),
            "new_assignee": str(new_user_id),
        },
    )

    db.flush()
    return task


def decide_task(
    db,
    tenant_id,
    task_id,
    user_id,
    user_role,
    response_data,
    decision,
):
    if decision not in {"completed", "rejected"}:
        raise HTTPException(400, "Invalid task decision")

    task = db.scalar(
        select(Task)
        .where(
            Task.id == task_id,
            Task.tenant_id == tenant_id,
        )
        .with_for_update()
    )

    if task is None:
        raise HTTPException(404, "Task not found")

    if task.assigned_to != user_id and user_role != "admin":
        raise HTTPException(
            403,
            "Not authorized to process this task",
        )

    if task.status != "pending":
        raise HTTPException(
            409,
            "Task has already been processed",
        )

    execution = db.scalar(
        select(WorkflowExecution)
        .where(
            WorkflowExecution.id == task.execution_id,
            WorkflowExecution.tenant_id == tenant_id,
        )
        .with_for_update()
    )

    if execution is None or execution.status != "paused":
        raise HTTPException(
            409,
            "Associated workflow execution is not paused",
        )

    validate_task_response(task, response_data)

    task.status = decision
    task.response_data = response_data
    task.completed_at = datetime.now(timezone.utc)

    create_audit_log(
        db=db,
        tenant_id=tenant_id,
        user_id=user_id,
        action=f"task.{decision}",
        resource_type="task",
        resource_id=str(task.id),
        details={
            "execution_id": str(execution.id),
            "response_data": response_data,
        },
    )

    resume_after_task(db, task, decision)

    db.flush()
    return task


def reassign_inactive_user_tasks(
    db: Session,
    tenant_id: uuid.UUID,
    inactive_user_id: uuid.UUID,
    replacement_user_id: uuid.UUID,
):
    """
    Reassign pending tasks from an inactive user.
    Call this inside the transaction that deactivates the user.
    """

    replacement = db.scalar(
        select(User).where(
            User.id == replacement_user_id,
            User.tenant_id == tenant_id,
            User.is_active.is_(True),
        )
    )

    if replacement is None:
        raise HTTPException(
            400,
            "Replacement user must be active and belong to this tenant",
        )

    inactive_user = db.scalar(
        select(User).where(
            User.id == inactive_user_id,
            User.tenant_id == tenant_id,
        )
    )

    if inactive_user is None:
        raise HTTPException(404, "User not found")

    tasks = db.scalars(
        select(Task)
        .where(
            Task.tenant_id == tenant_id,
            Task.assigned_to == inactive_user_id,
            Task.status == "pending",
        )
        .with_for_update()
    ).all()

    for task in tasks:
        task.assigned_to = replacement_user_id

        create_audit_log(
            db=db,
            tenant_id=tenant_id,
            action="task.auto_reassigned",
            resource_type="task",
            resource_id=str(task.id),
            details={
                "previous_assignee": str(inactive_user_id),
                "new_assignee": str(replacement_user_id),
            },
        )

    db.flush()

    return len(tasks)