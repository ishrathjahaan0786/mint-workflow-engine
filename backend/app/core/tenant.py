import uuid

from fastapi import Depends

from app.models.user import User
from app.core.dependencies import get_current_user


def get_current_tenant_id(
    current_user: User = Depends(get_current_user),
) -> uuid.UUID:

    return current_user.tenant_id