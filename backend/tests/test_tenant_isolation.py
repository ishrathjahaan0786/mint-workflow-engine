import uuid

from sqlalchemy import text

from app.db.database import SessionLocal, set_tenant_context


def test_rls_blocks_other_tenant_data():
    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()

    db = SessionLocal()

    try:
        # Start a transaction with Tenant A's context.
        with db.begin():
            set_tenant_context(db, tenant_a)

            visible_tenants = db.execute(
                text("SELECT id FROM tenants")
            ).fetchall()

            # Tenant A cannot see Tenant B's tenant record.
            assert all(
                str(row[0]) == str(tenant_a)
                for row in visible_tenants
            )

        # Start a separate transaction with Tenant B's context.
        with db.begin():
            set_tenant_context(db, tenant_b)

            visible_tenants = db.execute(
                text("SELECT id FROM tenants")
            ).fetchall()

            assert all(
                str(row[0]) == str(tenant_b)
                for row in visible_tenants
            )

    finally:
        db.close()