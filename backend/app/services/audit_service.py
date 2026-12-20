from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog


def create_audit_log(
    db: Session,
    tenant_id,
    action: str,
    resource_type: str,
    resource_id: str | None = None,
    user_id=None,
    details: dict | None = None,
):
    log = AuditLog(
        tenant_id=tenant_id,
        user_id=user_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        details=details or {},
    )

    db.add(log)
    db.flush()

    return log