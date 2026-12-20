from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user
from app.core.security import verify_password, create_access_token

from app.db.database import get_db, set_tenant_context

from app.models.user import User
from app.models.tenant import Tenant

from app.schemas.auth import (
    LoginRequest,
    TokenResponse,
    UserResponse,
)


router = APIRouter(
    prefix="/auth",
    tags=["Authentication"],
)


@router.post(
    "/login",
    response_model=TokenResponse,
)
def login(
    login_data: LoginRequest,
    db: Session = Depends(get_db),
):
    set_tenant_context(
        db,
        login_data.tenant_id,
    )

    tenant = db.scalar(
        select(Tenant).where(
            Tenant.id == login_data.tenant_id,
            Tenant.is_active.is_(True),
        )
    )

    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )

    user = db.scalar(
        select(User).where(
            User.tenant_id == login_data.tenant_id,
            User.email == str(login_data.email).lower(),
            User.is_active.is_(True),
        )
    )

    if user is None or not verify_password(
        login_data.password,
        user.password_hash,
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )

    access_token = create_access_token(
        user_id=user.id,
        tenant_id=user.tenant_id,
    )

    return TokenResponse(
        access_token=access_token,
        token_type="bearer",
    )


@router.get(
    "/me",
    response_model=UserResponse,
)
def get_my_profile(
    current_user: User = Depends(get_current_user),
):
    return current_user