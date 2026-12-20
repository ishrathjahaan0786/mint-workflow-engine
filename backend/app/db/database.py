import os
import uuid

from dotenv import load_dotenv
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker, Session

load_dotenv()

DATABASE_URL = os.getenv("APP_DATABASE_URL")

if not DATABASE_URL:
    raise RuntimeError("APP_DATABASE_URL is missing")

engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    echo=False,
)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)


def set_tenant_context(
    db: Session,
    tenant_id: uuid.UUID,
) -> None:
    """
    Set the authenticated tenant ID for the current transaction.
    PostgreSQL RLS policies use this value.
    """

    if not isinstance(tenant_id, uuid.UUID):
        raise ValueError("tenant_id must be a UUID")

    db.execute(
        text(
            "SELECT set_config("
            "'app.current_tenant', :tenant_id, true)"
        ),
        {"tenant_id": str(tenant_id)},
    )


def get_db():
    db = SessionLocal()

    try:
        yield db
    finally:
        db.close()