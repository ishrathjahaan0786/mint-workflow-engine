import hashlib
import hmac
import json
import time
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.database import get_db, set_tenant_context
from app.models.tenant import Tenant
from app.models.tenant_settings import TenantSettings
from app.models.workflow import Workflow
from app.models.workflow_version import WorkflowVersion
from app.models.workflow_execution import WorkflowExecution
from app.models.outbox_event import OutboxEvent

from app.services.audit_service import create_audit_log
from app.services.execution_service import start_execution
from app.core.webhook_rate_limit import check_rate_limit


router = APIRouter(
    prefix="/webhooks",
    tags=["Public Webhooks"],
)

MAX_BODY_SIZE = 1_048_576  # 1 MB
MAX_TIMESTAMP_DIFFERENCE = 300
MAX_IDEMPOTENCY_KEY_LENGTH = 255


def verify_signature(
    timestamp: str,
    signature: str,
    body: bytes,
    secret: str,
) -> bool:
    """
    Verify the webhook HMAC-SHA256 signature.

    Expected signature:
        HMAC_SHA256(secret, timestamp + "." + raw_request_body)

    The signature may optionally start with "sha256=".
    """

    try:
        request_timestamp = int(timestamp)
    except (TypeError, ValueError):
        return False

    current_timestamp = int(time.time())

    if abs(current_timestamp - request_timestamp) > MAX_TIMESTAMP_DIFFERENCE:
        return False

    if not signature or not secret:
        return False

    supplied_signature = signature.strip()

    if supplied_signature.startswith("sha256="):
        supplied_signature = supplied_signature[7:]

    signed_payload = timestamp.encode("utf-8") + b"." + body

    expected_signature = hmac.new(
        secret.encode("utf-8"),
        signed_payload,
        hashlib.sha256,
    ).hexdigest()

    return hmac.compare_digest(
        expected_signature,
        supplied_signature,
    )


def find_existing_execution(
    db: Session,
    tenant_id: uuid.UUID,
    workflow_id: uuid.UUID,
    idempotency_key: str,
):
    """
    Find an execution previously created with the same
    tenant, workflow, and idempotency key.
    """

    return db.scalar(
        select(WorkflowExecution).where(
            WorkflowExecution.tenant_id == tenant_id,
            WorkflowExecution.workflow_id == workflow_id,
            WorkflowExecution.idempotency_key == idempotency_key,
        )
    )


def execution_response(
    execution: WorkflowExecution,
    duplicate: bool = False,
) -> dict:
    """
    Standard response returned for webhook executions.
    """

    return {
        "execution_id": str(execution.id),
        "workflow_id": str(execution.workflow_id),
        "status": execution.status,
        "error_message": execution.error_message,
        "idempotent_replay": duplicate,
    }


@router.post("/{tenant_id}/{workflow_id}")
async def receive_webhook(
    tenant_id: uuid.UUID,
    workflow_id: uuid.UUID,
    request: Request,
    mode: Literal["sync", "async"] = Query(default="sync"),
    timestamp: str | None = Header(
        default=None,
        alias="X-MINT-Timestamp",
    ),
    signature: str | None = Header(
        default=None,
        alias="X-MINT-Signature",
    ),
    idempotency_key: str | None = Header(
        default=None,
        alias="Idempotency-Key",
        max_length=MAX_IDEMPOTENCY_KEY_LENGTH,
    ),
    db: Session = Depends(get_db),
):
    """
    Receive an external API webhook and trigger a published workflow.

    Supports:
    - HMAC-SHA256 signature verification
    - Timestamp validation
    - Tenant isolation
    - Request size validation
    - JSON payload validation
    - Tenant-specific rate limiting
    - Idempotency
    - Synchronous execution
    - Asynchronous execution through the transactional outbox
    """

    # ---------------------------------------------------------
    # 1. Validate required headers
    # ---------------------------------------------------------

    if not timestamp:
        raise HTTPException(
            status_code=401,
            detail="Missing X-MINT-Timestamp header",
        )

    if not signature:
        raise HTTPException(
            status_code=401,
            detail="Missing X-MINT-Signature header",
        )

    if not idempotency_key or not idempotency_key.strip():
        raise HTTPException(
            status_code=400,
            detail="A non-empty Idempotency-Key header is required",
        )

    idempotency_key = idempotency_key.strip()

    if len(idempotency_key) > MAX_IDEMPOTENCY_KEY_LENGTH:
        raise HTTPException(
            status_code=400,
            detail="Idempotency-Key exceeds the maximum allowed length",
        )

    # ---------------------------------------------------------
    # 2. Validate request size
    # ---------------------------------------------------------

    content_length = request.headers.get("content-length")

    if content_length:
        try:
            if int(content_length) > MAX_BODY_SIZE:
                raise HTTPException(
                    status_code=413,
                    detail="Webhook payload exceeds the 1 MB limit",
                )
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail="Invalid Content-Length header",
            )

    body = await request.body()

    if len(body) > MAX_BODY_SIZE:
        raise HTTPException(
            status_code=413,
            detail="Webhook payload exceeds the 1 MB limit",
        )

    # ---------------------------------------------------------
    # 3. Validate JSON payload
    # ---------------------------------------------------------

    try:
        payload = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(
            status_code=400,
            detail="Webhook body must contain valid JSON",
        )

    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=400,
            detail="Webhook payload must be a JSON object",
        )

    # ---------------------------------------------------------
    # 4. Establish tenant database context
    # ---------------------------------------------------------

    try:
        set_tenant_context(db, tenant_id)

        # -----------------------------------------------------
        # 5. Confirm tenant exists and is active
        # -----------------------------------------------------

        tenant = db.scalar(
            select(Tenant).where(
                Tenant.id == tenant_id,
                Tenant.is_active.is_(True),
            )
        )

        if tenant is None:
            raise HTTPException(
                status_code=404,
                detail="Tenant not found",
            )

        # -----------------------------------------------------
        # 6. Find tenant-owned workflow
        # -----------------------------------------------------

        workflow = db.scalar(
            select(Workflow).where(
                Workflow.id == workflow_id,
                Workflow.tenant_id == tenant_id,
            )
        )

        if workflow is None:
            raise HTTPException(
                status_code=404,
                detail="Workflow not found",
            )

        if workflow.status != "published":
            raise HTTPException(
                status_code=409,
                detail="Only published workflows can be triggered",
            )

        if workflow.trigger_type != "api":
            raise HTTPException(
                status_code=400,
                detail="This workflow does not support API triggers",
            )

        # -----------------------------------------------------
        # 7. Load tenant webhook settings
        # -----------------------------------------------------

        settings = db.scalar(
            select(TenantSettings).where(
                TenantSettings.tenant_id == tenant_id,
            )
        )

        if settings is None or not settings.webhook_signing_secret:
            raise HTTPException(
                status_code=503,
                detail="Webhook signing is not configured for this tenant",
            )

        # -----------------------------------------------------
        # 8. Verify HMAC signature and timestamp
        # -----------------------------------------------------

        if not verify_signature(
            timestamp=timestamp,
            signature=signature,
            body=body,
            secret=settings.webhook_signing_secret,
        ):
            raise HTTPException(
                status_code=401,
                detail="Invalid or expired webhook signature",
            )

        # -----------------------------------------------------
        # 9. Check idempotency before consuming rate limit
        # -----------------------------------------------------

        existing_execution = find_existing_execution(
            db=db,
            tenant_id=tenant_id,
            workflow_id=workflow_id,
            idempotency_key=idempotency_key,
        )

        if existing_execution is not None:
            return JSONResponse(
                status_code=200,
                content=execution_response(
                    existing_execution,
                    duplicate=True,
                ),
            )

        # -----------------------------------------------------
        # 10. Enforce tenant-specific rate limit
        # -----------------------------------------------------

        rate_limit = settings.rate_limit_ceiling

        if rate_limit is None or rate_limit <= 0:
            raise HTTPException(
                status_code=503,
                detail="Webhook rate limiting is not configured correctly",
            )

        rate_limit_result = check_rate_limit(
            tenant_id=tenant_id,
            limit=rate_limit,
        )

        if isinstance(rate_limit_result, tuple):
            allowed = rate_limit_result[0]
            retry_after = (
                rate_limit_result[1]
                if len(rate_limit_result) > 1
                else 60
            )
        else:
            allowed = bool(rate_limit_result)
            retry_after = 60

        if not allowed:
            raise HTTPException(
                status_code=429,
                detail="Webhook rate limit exceeded",
                headers={
                    "Retry-After": str(max(1, int(retry_after))),
                },
            )

        # -----------------------------------------------------
        # 11. Handle asynchronous execution
        # -----------------------------------------------------

        if mode == "async":

            published_version = db.scalar(
                select(WorkflowVersion)
                .where(
                    WorkflowVersion.workflow_id == workflow_id,
                    WorkflowVersion.status == "published",
                )
                .order_by(WorkflowVersion.version_number.desc())
                .limit(1)
            )

            if published_version is None:
                raise HTTPException(
                    status_code=409,
                    detail="No published workflow version found",
                )

            execution = WorkflowExecution(
                id=uuid.uuid4(),
                tenant_id=tenant_id,
                workflow_id=workflow_id,
                workflow_version_id=published_version.id,
                status="queued",
                trigger_payload=payload,
                execution_context=payload,
                idempotency_key=idempotency_key,
            )

            db.add(execution)
            db.flush()

            # Transactional outbox event.
            # The execution and its dispatch event are committed
            # together, preventing lost queue messages.

            outbox_event = OutboxEvent(
                id=uuid.uuid4(),
                tenant_id=tenant_id,
                execution_id=execution.id,
                event_type="workflow.execute",
                payload={
                    "tenant_id": str(tenant_id),
                    "execution_id": str(execution.id),
                },
                status="pending",
                attempts=0,
            )

            db.add(outbox_event)

            create_audit_log(
                db=db,
                tenant_id=tenant_id,
                action="workflow.execution.queued",
                resource_type="workflow_execution",
                resource_id=str(execution.id),
                details={
                    "workflow_id": str(workflow_id),
                    "mode": "async",
                    "idempotency_key": idempotency_key,
                },
            )

            db.commit()

            return JSONResponse(
                status_code=202,
                content=execution_response(
                    execution,
                    duplicate=False,
                ),
            )

        # -----------------------------------------------------
        # 12. Handle synchronous execution
        # -----------------------------------------------------

        execution = start_execution(
            db=db,
            workflow=workflow,
            payload=payload,
            idempotency_key=idempotency_key,
        )

        create_audit_log(
            db=db,
            tenant_id=tenant_id,
            action="workflow.execution.started",
            resource_type="workflow_execution",
            resource_id=str(execution.id),
            details={
                "workflow_id": str(workflow_id),
                "mode": "sync",
                "idempotency_key": idempotency_key,
            },
        )

        db.commit()

        return JSONResponse(
            status_code=200,
            content=execution_response(
                execution,
                duplicate=False,
            ),
        )

    except IntegrityError:
        # Another concurrent request may have created the same
        # tenant/workflow/idempotency-key combination.

        db.rollback()
        set_tenant_context(db, tenant_id)

        existing_execution = find_existing_execution(
            db=db,
            tenant_id=tenant_id,
            workflow_id=workflow_id,
            idempotency_key=idempotency_key,
        )

        if existing_execution is not None:
            return JSONResponse(
                status_code=200,
                content=execution_response(
                    existing_execution,
                    duplicate=True,
                ),
            )

        raise HTTPException(
            status_code=409,
            detail="Webhook execution conflict",
        )

    except HTTPException:
        db.rollback()
        raise

    except Exception:
        db.rollback()
        raise
