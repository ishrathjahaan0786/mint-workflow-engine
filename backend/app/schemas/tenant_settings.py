from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field


class TenantSettingsUpdate(BaseModel):
    rate_limit_ceiling: int = Field(
        ge=1,
        le=10000,
    )


class TenantSettingsResponse(BaseModel):
    tenant_id: str
    rate_limit_ceiling: int
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class WebhookSecretRotationResponse(BaseModel):
    message: str
    webhook_signing_secret: str