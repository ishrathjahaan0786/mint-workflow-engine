import os
import secrets

from dotenv import load_dotenv
from sqlalchemy import URL, create_engine, select
from sqlalchemy.orm import sessionmaker

from app.models.tenant import Tenant
from app.models.tenant_settings import TenantSettings
from app.models.user import User
from app.models.workflow import Workflow
from app.models.workflow_version import WorkflowVersion
from app.models.workflow_node import WorkflowNode
from app.models.workflow_edge import WorkflowEdge

from app.core.security import hash_password
from app.services.webhook_service import validate_webhook_url


load_dotenv()

admin_url = URL.create(
    drivername="postgresql+psycopg",
    username=os.getenv("POSTGRES_ADMIN_USER"),
    password=os.getenv("POSTGRES_ADMIN_PASSWORD"),
    host=os.getenv("DB_HOST"),
    port=int(os.getenv("DB_PORT", "5433")),
    database=os.getenv("POSTGRES_DB"),
)

engine = create_engine(
    admin_url,
    pool_pre_ping=True,
)

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
)


TENANTS = [
    {
        "name": "Tenant Alpha",
        "slug": "tenant-alpha",
        "users": [
            {
                "name": "Alpha Admin",
                "email": "admin@alpha.local",
                "password": "AlphaDemo@123",
                "role": "admin",
            },
            {
                "name": "Alpha Member",
                "email": "member@alpha.local",
                "password": "AlphaDemo@123",
                "role": "member",
            },
        ],
    },
    {
        "name": "Tenant Beta",
        "slug": "tenant-beta",
        "users": [
            {
                "name": "Beta Admin",
                "email": "admin@beta.local",
                "password": "BetaDemo@123",
                "role": "admin",
            },
            {
                "name": "Beta Member",
                "email": "member@beta.local",
                "password": "BetaDemo@123",
                "role": "member",
            },
        ],
    },
]


def resolve_demo_webhook_url() -> str:
    url = os.getenv("MINT_DEMO_WEBHOOK_URL", "").strip()
    if not url:
        raise RuntimeError(
            "MINT_DEMO_WEBHOOK_URL is not configured. "
            "Set MINT_DEMO_WEBHOOK_URL in your environment to a public HTTPS "
            "webhook endpoint (port 443, no credentials or private IPs) before running seed.py."
        )
    validate_webhook_url(url)
    return url


def resolve_assignee(db, tenant, preferred_user=None):
    if (
        preferred_user is not None
        and preferred_user.tenant_id == tenant.id
        and preferred_user.is_active
    ):
        return preferred_user

    assignee = db.scalar(
        select(User)
        .where(
            User.tenant_id == tenant.id,
            User.is_active.is_(True),
        )
        .order_by(User.created_at.asc())
        .limit(1)
    )
    if assignee is None:
        raise RuntimeError(
            f"No active user found for tenant '{tenant.slug}' to assign seeded tasks."
        )
    return assignee


def build_graph(
    workflow_number: int,
    assigned_to: str,
    webhook_url: str,
):
    suffix = str(workflow_number)

    nodes = [
        {
            "node_key": f"trigger_{suffix}",
            "node_type": "trigger",
            "name": "API Trigger",
            "config": {
                "event": "api",
            },
            "position_x": 100,
            "position_y": 200,
        },
        {
            "node_key": f"condition_{suffix}",
            "node_type": "condition",
            "name": "Check Request Amount",
            "config": {
                "conditions": [
                    {
                        "field": "amount",
                        "operator": ">",
                        "value": 1000,
                    }
                ],
                "logic": "AND",
            },
            "position_x": 350,
            "position_y": 200,
        },
        {
            "node_key": f"webhook_{suffix}",
            "node_type": "webhook",
            "name": "Notify External System",
            "config": {
                "method": "POST",
                "url": webhook_url,
                "headers": {
                    "Content-Type": "application/json",
                },
                "body": {
                    "event": "request_approved",
                    "amount": "{{amount}}",
                },
                "timeout": 15,
                "retries": 2,
            },
            "position_x": 650,
            "position_y": 100,
        },
        {
            "node_key": f"task_{suffix}",
            "node_type": "task",
            "name": "Human Approval",
            "config": {
                "task_type": "approval",
                "title": "Review workflow request",
                "description": "Review the incoming request.",
                "assigned_to": str(assigned_to),
                "form_data": {
                    "fields": [
                        {
                            "name": "decision",
                            "type": "select",
                            "required": True,
                            "options": [
                                "approve",
                                "reject",
                            ],
                        }
                    ]
                },
            },
            "position_x": 650,
            "position_y": 350,
        },
    ]

    edges = [
        {
            "source_node_key": f"trigger_{suffix}",
            "target_node_key": f"condition_{suffix}",
            "branch_key": "default",
        },
        {
            "source_node_key": f"condition_{suffix}",
            "target_node_key": f"webhook_{suffix}",
            "branch_key": "true",
        },
        {
            "source_node_key": f"condition_{suffix}",
            "target_node_key": f"task_{suffix}",
            "branch_key": "false",
        },
        {
            "source_node_key": f"webhook_{suffix}",
            "target_node_key": f"task_{suffix}",
            "branch_key": "success",
        },
    ]

    return {
        "nodes": nodes,
        "edges": edges,
    }


def create_tenant(db, tenant_data):
    tenant = db.scalar(
        select(Tenant).where(
            Tenant.slug == tenant_data["slug"]
        )
    )

    if tenant:
        print(f"Tenant exists: {tenant.slug}")
        return tenant

    tenant = Tenant(
        name=tenant_data["name"],
        slug=tenant_data["slug"],
        timezone="UTC",
        is_active=True,
    )

    db.add(tenant)
    db.flush()

    print(f"Created tenant: {tenant.slug}")

    return tenant


def create_users(db, tenant, users_data):
    users = {}

    for item in users_data:
        user = db.scalar(
            select(User).where(
                User.tenant_id == tenant.id,
                User.email == item["email"],
            )
        )

        if user is None:
            user = User(
                tenant_id=tenant.id,
                name=item["name"],
                email=item["email"],
                password_hash=hash_password(
                    item["password"]
                ),
                role=item["role"],
                is_active=True,
            )

            db.add(user)
            db.flush()

            print(f"Created user: {item['email']}")
        else:
            print(f"User exists: {item['email']}")

        users[item["role"]] = user

    return users


def create_tenant_settings(db, tenant):
    settings = db.scalar(
        select(TenantSettings).where(
            TenantSettings.tenant_id == tenant.id
        )
    )

    if settings is None:
        settings = TenantSettings(
            tenant_id=tenant.id,
            webhook_signing_secret=secrets.token_urlsafe(32),
            rate_limit_ceiling=100,
        )

        db.add(settings)

        print(f"Created settings for {tenant.slug}")


def create_workflow(
    db,
    tenant,
    admin,
    workflow_number,
    webhook_url: str,
):
    workflow_name = (
        f"{tenant.name} Demo Workflow {workflow_number}"
    )

    existing = db.scalar(
        select(Workflow).where(
            Workflow.tenant_id == tenant.id,
            Workflow.name == workflow_name,
        )
    )

    if existing:
        print(f"Workflow already exists: {workflow_name}")
        return existing

    workflow = Workflow(
        tenant_id=tenant.id,
        name=workflow_name,
        description=(
            "Demonstration workflow containing API trigger, "
            "condition, outbound webhook and human task nodes."
        ),
        status="draft",
        trigger_type="api",
        webhook_slug=(
            f"{tenant.slug}-demo-{workflow_number}"
        ),
        created_by=admin.id,
    )

    db.add(workflow)
    db.flush()

    assignee = resolve_assignee(db, tenant, preferred_user=admin)
    graph = build_graph(
        workflow_number,
        assigned_to=str(assignee.id),
        webhook_url=webhook_url,
    )

    version = WorkflowVersion(
        workflow_id=workflow.id,
        version_number=1,
        graph=graph,
        status="draft",
    )

    db.add(version)
    db.flush()

    node_map = {}

    for node_data in graph["nodes"]:
        node = WorkflowNode(
            workflow_version_id=version.id,
            node_key=node_data["node_key"],
            node_type=node_data["node_type"],
            name=node_data["name"],
            config=node_data["config"],
            position_x=node_data["position_x"],
            position_y=node_data["position_y"],
        )

        db.add(node)
        db.flush()

        node_map[node.node_key] = node

    for edge_data in graph["edges"]:
        edge = WorkflowEdge(
            workflow_version_id=version.id,
            source_node_id=node_map[
                edge_data["source_node_key"]
            ].id,
            target_node_id=node_map[
                edge_data["target_node_key"]
            ].id,
            branch_key=edge_data["branch_key"],
        )

        db.add(edge)

    version.status = "published"
    workflow.status = "published"

    db.flush()

    print(f"Created and published: {workflow_name}")

    return workflow


def seed_database():
    webhook_url = resolve_demo_webhook_url()

    with SessionLocal.begin() as db:

        for tenant_data in TENANTS:

            tenant = create_tenant(
                db,
                tenant_data,
            )

            users = create_users(
                db,
                tenant,
                tenant_data["users"],
            )

            create_tenant_settings(
                db,
                tenant,
            )

            admin = users["admin"]

            for workflow_number in (1, 2):
                create_workflow(
                    db,
                    tenant,
                    admin,
                    workflow_number,
                    webhook_url=webhook_url,
                )

    print("\n================================")
    print("DATABASE SEEDING COMPLETED")
    print("================================")
    print("Tenants: 2")
    print("Users: 4")
    print("Workflows: 4")
    print("Each workflow contains 4 node types.")
    print("All seeded workflows are published.")


if __name__ == "__main__":
    try:
        seed_database()
    finally:
        engine.dispose()