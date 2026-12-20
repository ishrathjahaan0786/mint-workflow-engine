import uuid
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class TenantSettingsUpdate(BaseModel):
    rate_limit_ceiling: int | None = Field(
        default=None,
        ge=1,
        le=10000,
    )
    timezone: str | None = Field(
        default=None,
        min_length=1,
        max_length=50,
    )

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Timezone cannot be empty")
        try:
            ZoneInfo(cleaned)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError(f"Invalid IANA timezone: {cleaned}")
        return cleaned

    @model_validator(mode="after")
    def require_at_least_one_field(self):
        if self.rate_limit_ceiling is None and self.timezone is None:
            raise ValueError("At least one setting field must be provided")
        return self


class TenantSettingsResponse(BaseModel):
    tenant_id: str
    rate_limit_ceiling: int
    timezone: str = "UTC"
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class TenantInfoResponse(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    timezone: str
    is_active: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class WebhookSecretRotationResponse(BaseModel):
    message: str
    webhook_signing_secret: str