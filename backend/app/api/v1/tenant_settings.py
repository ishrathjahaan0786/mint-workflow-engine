import secrets

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.database import get_db, set_tenant_context
from app.core.dependencies import get_current_user

from app.models.user import User
from app.models.tenant_settings import TenantSettings

from app.schemas.tenant_settings import (
    TenantSettingsUpdate,
    TenantSettingsResponse,
    WebhookSecretRotationResponse,
)

from app.services.audit_service import create_audit_log


router = APIRouter(
    prefix="/tenant/settings",
    tags=["Tenant Settings"],
)


def get_or_create_settings(db: Session, tenant_id):
    settings = db.get(TenantSettings, tenant_id)

    if settings is None:
        settings = TenantSettings(
            tenant_id=tenant_id,
            webhook_signing_secret=secrets.token_urlsafe(48),
            rate_limit_ceiling=100,
        )

        db.add(settings)
        db.flush()

    return settings


@router.get("", response_model=TenantSettingsResponse)
def get_tenant_settings(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    settings = get_or_create_settings(
        db,
        current_user.tenant_id,
    )

    db.commit()

    set_tenant_context(db, current_user.tenant_id)
    db.refresh(settings)

    return settings


@router.patch("", response_model=TenantSettingsResponse)
def update_tenant_settings(
    data: TenantSettingsUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if current_user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="Only tenant administrators can update settings",
        )

    settings = get_or_create_settings(
        db,
        current_user.tenant_id,
    )

    settings.rate_limit_ceiling = data.rate_limit_ceiling

    create_audit_log(
        db=db,
        tenant_id=current_user.tenant_id,
        user_id=current_user.id,
        action="tenant_settings_updated",
        resource_type="tenant_settings",
        resource_id=str(current_user.tenant_id),
        details={
            "rate_limit_ceiling": data.rate_limit_ceiling,
        },
    )

    db.commit()

    set_tenant_context(db, current_user.tenant_id)
    db.refresh(settings)

    return settings


@router.post(
    "/rotate-webhook-secret",
    response_model=WebhookSecretRotationResponse,
)
def rotate_webhook_secret(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if current_user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="Only tenant administrators can rotate webhook secrets",
        )

    settings = get_or_create_settings(
        db,
        current_user.tenant_id,
    )

    new_secret = secrets.token_urlsafe(48)

    settings.webhook_signing_secret = new_secret

    create_audit_log(
        db=db,
        tenant_id=current_user.tenant_id,
        user_id=current_user.id,
        action="webhook_secret_rotated",
        resource_type="tenant_settings",
        resource_id=str(current_user.tenant_id),
    )

    db.commit()

    return {
        "message": "Webhook signing secret rotated successfully",
        "webhook_signing_secret": new_secret,
    }