import uuid

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, EmailStr
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user
from app.db.database import get_db
from app.models.user import User


router = APIRouter(
    prefix="/users",
    tags=["Users"],
)


class TenantUserResponse(BaseModel):
    id: uuid.UUID
    name: str
    email: EmailStr
    role: str
    is_active: bool

    model_config = ConfigDict(from_attributes=True)


@router.get("", response_model=list[TenantUserResponse])
def list_tenant_users(
    active_only: bool = Query(default=True),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Return safe fields for users belonging strictly to the
    authenticated user's tenant. Never exposes password hashes or tokens.
    """
    query = select(User).where(
        User.tenant_id == current_user.tenant_id,
    )

    if active_only:
        query = query.where(User.is_active.is_(True))

    query = (
        query
        .order_by(User.name.asc())
        .offset(skip)
        .limit(limit)
    )

    return db.execute(query).scalars().all()
