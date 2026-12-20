import logging
import uuid
from datetime import datetime, timezone

from celery import shared_task
from sqlalchemy import select

from app.db.database import SessionLocal, set_tenant_context
from app.models.workflow_execution import WorkflowExecution
from app.models.workflow_version import WorkflowVersion
from app.services.execution_service import run_workflow

logger = logging.getLogger(__name__)


@shared_task(
    bind=True,
    name="app.tasks.workflow_tasks.execute_workflow_task",
    max_retries=8,
    acks_late=True,
)
def execute_workflow_task(self, tenant_id: str, execution_id: str):
    """
    Execute a queued workflow.

    The execution is loaded inside a tenant-scoped database transaction.
    Duplicate Celery deliveries are ignored if the execution is no longer queued.
    """

    tenant_uuid = uuid.UUID(tenant_id)
    execution_uuid = uuid.UUID(execution_id)

    try:
        with SessionLocal.begin() as db:
            # Establish tenant isolation for this transaction.
            set_tenant_context(db, tenant_uuid)

            # Lock the execution to prevent concurrent workers from
            # starting the same queued execution simultaneously.
            execution = db.execute(
                select(WorkflowExecution)
                .where(
                    WorkflowExecution.id == execution_uuid,
                    WorkflowExecution.tenant_id == tenant_uuid,
                )
                .with_for_update()
            ).scalar_one_or_none()

            if execution is None:
                logger.warning(
                    "Execution %s not found for tenant %s",
                    execution_id,
                    tenant_id,
                )
                return {"status": "not_found"}

            # Prevent duplicate execution when Celery redelivers a task.
            if execution.status != "queued":
                logger.info(
                    "Execution %s is already %s; skipping",
                    execution_id,
                    execution.status,
                )
                return {"status": execution.status, "skipped": True}

            # Load the exact workflow version associated with this execution.
            version = db.execute(
                select(WorkflowVersion).where(
                    WorkflowVersion.id == execution.workflow_version_id,
                    WorkflowVersion.workflow_id == execution.workflow_id,
                )
            ).scalar_one_or_none()

            if version is None:
                execution.status = "failed"
                execution.error_message = "Workflow version not found."
                execution.completed_at = datetime.now(timezone.utc)

                logger.error(
                    "Workflow version missing for execution %s",
                    execution_id,
                )

                return {"status": "failed", "reason": "version_not_found"}

            execution.status = "running"

            if execution.started_at is None:
                execution.started_at = datetime.now(timezone.utc)

            # Execute the workflow graph.
            # run_workflow handles completed, paused and failed states.
            run_workflow(db, execution, version)

            logger.info(
                "Execution %s finished with status %s",
                execution_id,
                execution.status,
            )

            return {
                "status": execution.status,
                "execution_id": execution_id,
            }

    except Exception as exc:
        logger.exception(
            "Unexpected error while executing workflow %s",
            execution_id,
        )

        # Retry unexpected infrastructure/database failures.
        if self.request.retries < self.max_retries:
            raise self.retry(
                exc=exc,
                countdown=min(30 * (2 ** self.request.retries), 900),
            )

        # Retry limit reached. Make a best-effort attempt to record failure.
        try:
            with SessionLocal.begin() as db:
                set_tenant_context(db, tenant_uuid)

                execution = db.execute(
                    select(WorkflowExecution)
                    .where(
                        WorkflowExecution.id == execution_uuid,
                        WorkflowExecution.tenant_id == tenant_uuid,
                    )
                    .with_for_update()
                ).scalar_one_or_none()

                if execution and execution.status == "queued":
                    execution.status = "failed"
                    execution.error_message = (
                        "Workflow execution failed after maximum retries."
                    )
                    execution.completed_at = datetime.now(timezone.utc)

        except Exception:
            logger.exception(
                "Could not record final failure for execution %s",
                execution_id,
            )

        return {
            "status": "failed",
            "reason": "maximum_retries_exceeded",
        }