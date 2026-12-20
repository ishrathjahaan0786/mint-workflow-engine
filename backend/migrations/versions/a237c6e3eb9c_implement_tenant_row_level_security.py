from typing import Sequence, Union

from alembic import op

# Revision identifiers
revision: str = "a237c6e3eb9c"
down_revision: Union[str, Sequence[str], None] = "d20d20417cf1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


TABLES = [
    "tenants",
    "users",
    "tenant_settings",
    "workflows",
    "workflow_versions",
    "workflow_nodes",
    "workflow_edges",
    "workflow_executions",
    "node_executions",
    "tasks",
    "audit_logs",
]


def upgrade() -> None:

    # Enable Row-Level Security on all application tables
    for table in TABLES:
        op.execute(
            f'ALTER TABLE public."{table}" ENABLE ROW LEVEL SECURITY'
        )

        op.execute(
            f'ALTER TABLE public."{table}" FORCE ROW LEVEL SECURITY'
        )

    tenant_id = """
        NULLIF(current_setting('app.current_tenant', true), '')::uuid
    """

    policies = {
        "tenants": f"id = {tenant_id}",

        "users": f"tenant_id = {tenant_id}",

        "tenant_settings": f"tenant_id = {tenant_id}",

        "workflows": f"tenant_id = {tenant_id}",

        "workflow_executions": f"tenant_id = {tenant_id}",

        "tasks": f"tenant_id = {tenant_id}",

        "audit_logs": f"tenant_id = {tenant_id}",

        "workflow_versions": f"""
            EXISTS (
                SELECT 1
                FROM public.workflows w
                WHERE w.id = workflow_versions.workflow_id
                AND w.tenant_id = {tenant_id}
            )
        """,

        "workflow_nodes": f"""
            EXISTS (
                SELECT 1
                FROM public.workflow_versions v
                JOIN public.workflows w
                    ON w.id = v.workflow_id
                WHERE v.id = workflow_nodes.workflow_version_id
                AND w.tenant_id = {tenant_id}
            )
        """,

        "workflow_edges": f"""
            EXISTS (
                SELECT 1
                FROM public.workflow_versions v
                JOIN public.workflows w
                    ON w.id = v.workflow_id
                WHERE v.id = workflow_edges.workflow_version_id
                AND w.tenant_id = {tenant_id}
            )
        """,

        "node_executions": f"""
            EXISTS (
                SELECT 1
                FROM public.workflow_executions e
                WHERE e.id = node_executions.execution_id
                AND e.tenant_id = {tenant_id}
            )
        """,
    }

    # Create tenant isolation policies
    for table, condition in policies.items():

        op.execute(
            f"""
            CREATE POLICY tenant_isolation
            ON public."{table}"
            FOR ALL
            TO app_user
            USING ({condition})
            WITH CHECK ({condition})
            """
        )


def downgrade() -> None:

    # Remove policies and disable RLS
    for table in TABLES:

        op.execute(
            f'DROP POLICY IF EXISTS tenant_isolation '
            f'ON public."{table}"'
        )

        op.execute(
            f'ALTER TABLE public."{table}" NO FORCE ROW LEVEL SECURITY'
        )

        op.execute(
            f'ALTER TABLE public."{table}" DISABLE ROW LEVEL SECURITY'
        )