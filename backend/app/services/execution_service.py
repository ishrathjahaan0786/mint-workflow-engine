import uuid
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.workflow import Workflow
from app.models.workflow_version import WorkflowVersion
from app.models.workflow_node import WorkflowNode
from app.models.workflow_edge import WorkflowEdge
from app.models.workflow_execution import WorkflowExecution
from app.models.node_execution import NodeExecution
from app.models.task import Task
from app.models.user import User

from app.services.webhook_service import execute_webhook


def utc_now():
    return datetime.now(timezone.utc)


def get_published_version(
    db: Session,
    workflow_id: uuid.UUID,
):
    return db.execute(
        select(WorkflowVersion)
        .where(
            WorkflowVersion.workflow_id == workflow_id,
            WorkflowVersion.status == "published",
        )
        .order_by(
            WorkflowVersion.version_number.desc()
        )
        .limit(1)
    ).scalar_one_or_none()


def start_execution(
    db: Session,
    workflow: Workflow,
    payload: dict,
    idempotency_key: str | None = None,
):
    if idempotency_key is not None:
        existing = db.execute(
            select(WorkflowExecution).where(
                WorkflowExecution.tenant_id == workflow.tenant_id,
                WorkflowExecution.workflow_id == workflow.id,
                WorkflowExecution.idempotency_key == idempotency_key,
            )
        ).scalar_one_or_none()

        if existing:
            return existing

    version = get_published_version(db, workflow.id)

    if version is None:
        raise HTTPException(
            status_code=400,
            detail="Workflow has no published version",
        )

    execution = WorkflowExecution(
        tenant_id=workflow.tenant_id,
        workflow_id=workflow.id,
        workflow_version_id=version.id,
        status="running",
        trigger_payload=payload,
        execution_context=payload.copy(),
        idempotency_key=idempotency_key,
        started_at=utc_now(),
    )

    try:
        with db.begin_nested():
            db.add(execution)
            db.flush()
    except IntegrityError:
        if idempotency_key is None:
            raise

        existing = db.execute(
            select(WorkflowExecution).where(
                WorkflowExecution.tenant_id == workflow.tenant_id,
                WorkflowExecution.workflow_id == workflow.id,
                WorkflowExecution.idempotency_key == idempotency_key,
            )
        ).scalar_one_or_none()

        if existing:
            return existing

        raise

    run_workflow(db, execution, version)
    db.flush()

    return execution

def get_context_value(context: dict, field: str):
    """
    Supports nested paths such as customer.email.
    """

    value = context

    for part in field.split("."):
        if not isinstance(value, dict):
            return None

        value = value.get(part)

    return value


def evaluate_single_condition(
    condition: dict,
    context: dict,
) -> bool:

    field = condition.get("field")
    operator = condition.get("operator")
    expected = condition.get("value")

    if not isinstance(field, str) or not field:
        raise ValueError("Condition field is required")

    actual = get_context_value(context, field)

    if operator == "==":
        return actual == expected

    if operator == "!=":
        return actual != expected

    if operator == ">":
        return (
            actual is not None
            and expected is not None
            and actual > expected
        )

    if operator == ">=":
        return (
            actual is not None
            and expected is not None
            and actual >= expected
        )

    if operator == "<":
        return (
            actual is not None
            and expected is not None
            and actual < expected
        )

    if operator == "<=":
        return (
            actual is not None
            and expected is not None
            and actual <= expected
        )

    if operator == "contains":
        if isinstance(actual, (str, list, tuple, dict)):
            return expected in actual

        return False

    if operator == "starts_with":
        return (
            isinstance(actual, str)
            and isinstance(expected, str)
            and actual.startswith(expected)
        )

    if operator == "is_empty":
        return (
            actual is None
            or actual == ""
            or actual == []
            or actual == {}
        )

    raise ValueError(
        f"Unsupported condition operator: {operator}"
    )


def evaluate_condition(
    config: dict,
    context: dict,
) -> bool:

    conditions = config.get("conditions")

    if conditions is None:
        conditions = [config]

    if not isinstance(conditions, list) or not conditions:
        raise ValueError(
            "Condition must contain at least one condition"
        )

    logic = str(
        config.get(
            "logic",
            config.get("logical_operator", "AND"),
        )
    ).upper()

    if logic not in {"AND", "OR"}:
        raise ValueError(
            "Condition logic must be AND or OR"
        )

    results = [
        evaluate_single_condition(condition, context)
        for condition in conditions
    ]

    if logic == "AND":
        return all(results)

    return any(results)


def validate_task_assignee(
    db: Session,
    tenant_id: uuid.UUID,
    assigned_to,
):
    if not assigned_to:
        return None

    try:
        user_id = uuid.UUID(str(assigned_to))
    except (ValueError, TypeError):
        raise ValueError("Invalid task assignee ID")

    user = db.scalar(
        select(User).where(
            User.id == user_id,
            User.tenant_id == tenant_id,
            User.is_active.is_(True),
        )
    )

    if user is None:
        raise ValueError(
            "Task assignee must be an active user "
            "belonging to the same tenant"
        )

    return user_id


def select_next_node(
    node_type: str,
    output: dict,
    candidates: list,
):
    if not candidates:
        return None

    if node_type == "condition":
        branch = (
            "true"
            if output.get("result")
            else "false"
        )

    elif node_type == "webhook":
        branch = (
            "success"
            if output.get("success")
            else "failure"
        )

    elif node_type == "task":
        branch = output.get("decision")

    else:
        branch = "default"

    selected = [
        edge
        for edge in candidates
        if edge.branch_key == branch
    ]

    if len(selected) > 1:
        raise ValueError(
            f"Multiple outgoing edges selected for branch {branch}"
        )

    # Allow default as a fallback for successful task completion.
    if (
        not selected
        and node_type == "task"
        and branch == "completed"
    ):
        selected = [
            edge
            for edge in candidates
            if edge.branch_key == "default"
        ]

    if len(selected) > 1:
        raise ValueError("Multiple default edges found")

    return selected[0] if selected else None


def run_workflow(
    db: Session,
    execution: WorkflowExecution,
    version: WorkflowVersion,
    start_node_id=None,
):
    current_node_execution = None

    try:
        nodes = db.execute(
            select(WorkflowNode).where(
                WorkflowNode.workflow_version_id == version.id
            )
        ).scalars().all()

        edges = db.execute(
            select(WorkflowEdge).where(
                WorkflowEdge.workflow_version_id == version.id
            )
        ).scalars().all()

        node_map = {
            str(node.id): node
            for node in nodes
        }

        outgoing = {}

        for edge in edges:
            outgoing.setdefault(
                str(edge.source_node_id),
                [],
            ).append(edge)

        if start_node_id is None:
            triggers = [
                node
                for node in nodes
                if node.node_type == "trigger"
            ]

            if len(triggers) != 1:
                raise ValueError(
                    "Workflow must have exactly one trigger"
                )

            current_node = triggers[0]

        else:
            current_node = node_map.get(
                str(start_node_id)
            )

            if current_node is None:
                raise ValueError(
                    "Resume node not found"
                )

        visited = set()

        while current_node:

            node_id = str(current_node.id)

            if node_id in visited:
                raise ValueError(
                    "Workflow contains a cycle"
                )

            visited.add(node_id)

            current_node_execution = NodeExecution(
                execution_id=execution.id,
                node_id=current_node.id,
                status="running",
                input_data=(
                    execution.execution_context or {}
                ).copy(),
                started_at=utc_now(),
            )

            db.add(current_node_execution)
            db.flush()

            node_type = current_node.node_type
            config = current_node.config or {}

            if node_type == "trigger":
                output = (
                    execution.trigger_payload or {}
                ).copy()

            elif node_type == "condition":
                result = evaluate_condition(
                    config,
                    execution.execution_context or {},
                )

                output = {
                    "result": result
                }

            elif node_type == "task":

                assigned_to = validate_task_assignee(
                    db=db,
                    tenant_id=execution.tenant_id,
                    assigned_to=config.get("assigned_to"),
                )

                task = Task(
                    tenant_id=execution.tenant_id,
                    execution_id=execution.id,
                    node_execution_id=current_node_execution.id,
                    assigned_to=assigned_to,
                    title=config.get(
                        "title",
                        current_node.name,
                    ),
                    description=config.get("description"),
                    task_type=config.get(
                        "task_type",
                        "approval",
                    ),
                    form_data=config.get(
                        "form_data",
                        {},
                    ),
                    status="pending",
                )

                db.add(task)
                db.flush()

                current_node_execution.status = "waiting"
                current_node_execution.output_data = {
                    "task_required": True,
                    "task_id": str(task.id),
                }

                execution.status = "paused"

                return

            elif node_type == "webhook":

                output = execute_webhook(
                    config,
                    execution.execution_context or {},
                )

            else:
                raise ValueError(
                    f"Unsupported node type: {node_type}"
                )

            current_node_execution.output_data = output
            current_node_execution.status = "completed"
            current_node_execution.completed_at = utc_now()

            execution.execution_context = {
                **(execution.execution_context or {}),
                current_node.name: output,
            }

            # Also retain the latest node result under a stable key.
            execution.execution_context["last_node"] = {
                "node_id": str(current_node.id),
                "node_key": current_node.node_key,
                "node_type": node_type,
                "output": output,
            }

            candidates = outgoing.get(
                node_id,
                [],
            )

            selected = select_next_node(
                node_type,
                output,
                candidates,
            )

            if selected is None:
                current_node = None
                continue

            current_node = node_map.get(
                str(selected.target_node_id)
            )

            if current_node is None:
                raise ValueError(
                    "Target workflow node not found"
                )

        execution.status = "completed"
        execution.completed_at = utc_now()
        execution.error_message = None

    except Exception as exc:

        if current_node_execution is not None:
            current_node_execution.status = "failed"
            current_node_execution.error_message = str(exc)[:2000]
            current_node_execution.completed_at = utc_now()

        execution.status = "failed"
        execution.error_message = str(exc)[:2000]
        execution.completed_at = utc_now()


def resume_after_task(
    db: Session,
    task: Task,
    decision: str,
):
    if decision not in {"completed", "rejected"}:
        raise ValueError("Invalid task decision")

    node_execution = db.get(
        NodeExecution,
        task.node_execution_id,
    )

    if node_execution is None:
        raise ValueError(
            "Task node execution not found"
        )

    execution = db.get(
        WorkflowExecution,
        task.execution_id,
    )

    if execution is None:
        raise ValueError(
            "Workflow execution not found"
        )

    if execution.status != "paused":
        raise ValueError(
            "Workflow execution is not paused"
        )

    version = db.get(
        WorkflowVersion,
        execution.workflow_version_id,
    )

    if version is None:
        raise ValueError(
            "Workflow version not found"
        )

    edges = db.execute(
        select(WorkflowEdge).where(
            WorkflowEdge.workflow_version_id == version.id,
            WorkflowEdge.source_node_id == node_execution.node_id,
        )
    ).scalars().all()

    branch = decision

    selected = [
        edge
        for edge in edges
        if edge.branch_key == branch
    ]

    if (
        not selected
        and decision == "completed"
    ):
        selected = [
            edge
            for edge in edges
            if edge.branch_key == "default"
        ]

    if len(selected) > 1:
        raise ValueError(
            "Multiple task continuation branches found"
        )

    node_execution.status = "completed"
    node_execution.completed_at = utc_now()

    node_execution.output_data = {
        "task_id": str(task.id),
        "decision": decision,
        "response_data": task.response_data or {},
    }

    execution.execution_context = {
        **(execution.execution_context or {}),
        "task": {
            "task_id": str(task.id),
            "decision": decision,
            "response_data": task.response_data or {},
        },
    }

    if not selected:

        if decision == "rejected":
            execution.status = "failed"
            execution.error_message = (
                "Human task was rejected"
            )
        else:
            execution.status = "completed"
            execution.error_message = None

        execution.completed_at = utc_now()

        return execution

    execution.status = "running"

    run_workflow(
        db,
        execution,
        version,
        start_node_id=selected[0].target_node_id,
    )

    return execution