import uuid
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.v1.audit_logs import list_audit_logs
from app.api.v1.executions import (
    _fetch_enriched_node_executions,
    list_tenant_executions,
)
from app.api.v1.tenant_settings import get_current_tenant, update_tenant_settings
from app.api.v1.users import TenantUserResponse, list_tenant_users
from app.api.v1.workflow_versions import get_workflow_version_graph
from app.api.v1.workflows import delete_existing_workflow
from app.models.node_execution import NodeExecution
from app.models.tenant import Tenant
from app.models.tenant_settings import TenantSettings
from app.models.user import User
from app.models.workflow import Workflow
from app.models.workflow_version import WorkflowVersion
from app.schemas.execution import NodeExecutionResponse
from app.schemas.tenant_settings import TenantSettingsUpdate
from app.schemas.workflow_graph import NodeCreate
from app.services.ai_workflow_service import (
    get_tenant_context,
    validate_tenant_task_references,
)
from scripts.seed import build_graph, resolve_assignee, resolve_demo_webhook_url


def test_seed_build_graph_assigns_task_and_uses_configured_webhook():
    assignee_id = str(uuid.uuid4())
    webhook_url = "https://hooks.example.org/mint-demo"

    graph = build_graph(
        workflow_number=1,
        assigned_to=assignee_id,
        webhook_url=webhook_url,
    )

    webhook_node = next(n for n in graph["nodes"] if n["node_type"] == "webhook")
    task_node = next(n for n in graph["nodes"] if n["node_type"] == "task")

    assert webhook_node["config"]["url"] == webhook_url
    assert task_node["config"]["assigned_to"] == assignee_id


def test_seed_resolve_assignee_enforces_same_tenant_active_user():
    tenant = MagicMock(spec=Tenant)
    tenant.id = uuid.uuid4()
    tenant.slug = "tenant-alpha"

    other_tenant_user = MagicMock(spec=User)
    other_tenant_user.tenant_id = uuid.uuid4()
    other_tenant_user.is_active = True

    same_tenant_user = MagicMock(spec=User)
    same_tenant_user.id = uuid.uuid4()
    same_tenant_user.tenant_id = tenant.id
    same_tenant_user.is_active = True

    db = MagicMock()
    db.scalar.return_value = same_tenant_user

    resolved = resolve_assignee(db, tenant, preferred_user=other_tenant_user)
    assert resolved is same_tenant_user


def test_seed_resolve_demo_webhook_url_requires_env_and_validates(monkeypatch):
    monkeypatch.delenv("MINT_DEMO_WEBHOOK_URL", raising=False)
    with pytest.raises(RuntimeError, match="MINT_DEMO_WEBHOOK_URL is not configured"):
        resolve_demo_webhook_url()

    monkeypatch.setenv("MINT_DEMO_WEBHOOK_URL", "https://hooks.example.org/callback")
    with patch("scripts.seed.validate_webhook_url") as mock_validate:
        assert resolve_demo_webhook_url() == "https://hooks.example.org/callback"
        mock_validate.assert_called_once_with("https://hooks.example.org/callback")

    monkeypatch.setenv("MINT_DEMO_WEBHOOK_URL", "http://insecure.local/hook")
    with pytest.raises(ValueError, match="HTTPS"):
        resolve_demo_webhook_url()


def test_ai_get_tenant_context_merges_tasks_and_workflow_node_task_types():
    tenant_id = uuid.uuid4()
    active_user = MagicMock(spec=User)
    active_user.id = uuid.uuid4()

    db = MagicMock()
    db.scalars.side_effect = [
        MagicMock(all=lambda: [active_user]),
        MagicMock(all=lambda: ["approval", "  "]),
        MagicMock(
            all=lambda: [
                {"task_type": "approval"},
                {"task_type": "compliance_review"},
                {"task_type": None},
                {},
            ]
        ),
    ]

    users, task_types = get_tenant_context(db, tenant_id)
    assert users == [active_user]
    assert task_types == ["approval", "compliance_review"]


def test_ai_validate_tenant_task_references_rejects_unknown_task_type():
    user = MagicMock(spec=User)
    user.id = uuid.uuid4()

    node = NodeCreate(
        node_key="task_1",
        node_type="task",
        name="Review",
        config={"task_type": "invented_type", "assigned_to": str(user.id)},
    )

    with pytest.raises(HTTPException) as exc_info:
        validate_tenant_task_references([node], [user], ["approval"])

    assert exc_info.value.status_code == 400


def test_get_workflow_version_graph_returns_graph_payload():
    tenant_id = uuid.uuid4()
    workflow_id = uuid.uuid4()
    version_id = uuid.uuid4()

    user = MagicMock(spec=User)
    user.tenant_id = tenant_id

    workflow = MagicMock(spec=Workflow)
    workflow.id = workflow_id

    version = MagicMock(spec=WorkflowVersion)
    version.id = version_id
    version.version_number = 2
    version.status = "published"

    db = MagicMock()
    db.execute.return_value.scalar_one_or_none.return_value = version

    sample_nodes = [{"node_key": "t1", "node_type": "trigger", "name": "Start"}]
    sample_edges = []

    with (
        patch("app.api.v1.workflow_versions.get_workflow", return_value=workflow),
        patch(
            "app.api.v1.workflow_versions.load_relational_graph",
            return_value=(sample_nodes, sample_edges),
        ),
    ):
        result = get_workflow_version_graph(workflow_id, version_id, db, user)

    assert result.version_id == version_id
    assert result.version_number == 2
    assert result.graph == {"nodes": sample_nodes, "edges": sample_edges}


def test_tenant_user_response_omits_sensitive_fields():
    fields = set(TenantUserResponse.model_fields.keys())
    assert fields == {"id", "name", "email", "role", "is_active"}
    assert "password_hash" not in fields


def test_list_tenant_users_and_audit_logs_and_executions_execute_queries():
    tenant_id = uuid.uuid4()
    user = MagicMock(spec=User)
    user.tenant_id = tenant_id

    db = MagicMock()
    db.execute.return_value.scalars.return_value.all.return_value = []

    assert list_tenant_users(True, 0, 50, db, user) == []
    assert list_audit_logs(0, 50, None, None, db, user) == []
    assert list_tenant_executions(0, 20, None, None, db, user) == []
    assert db.execute.call_count == 3


def test_delete_workflow_soft_archives_without_cascade_delete():
    tenant_id = uuid.uuid4()
    workflow_id = uuid.uuid4()

    user = MagicMock(spec=User)
    user.tenant_id = tenant_id

    workflow = MagicMock(spec=Workflow)
    workflow.id = workflow_id
    workflow.tenant_id = tenant_id
    workflow.name = "Demo"
    workflow.description = None
    workflow.status = "archived"
    workflow.trigger_type = "api"
    workflow.webhook_slug = None
    workflow.created_at = "2026-01-01T00:00:00+00:00"
    workflow.updated_at = "2026-01-01T00:00:00+00:00"

    db = MagicMock()

    with (
        patch("app.api.v1.workflows.get_workflow", return_value=workflow),
        patch("app.api.v1.workflows.archive_workflow", return_value=workflow) as mock_archive,
    ):
        response = delete_existing_workflow(str(workflow_id), db, user)

    mock_archive.assert_called_once_with(db, workflow)
    assert response.status == "archived"
    db.commit.assert_called_once()


def test_tenant_settings_update_validation_and_timezone_persistence():
    with pytest.raises(ValidationError):
        TenantSettingsUpdate()

    with pytest.raises(ValidationError):
        TenantSettingsUpdate(timezone="Invalid/Zone_Does_Not_Exist")

    rate_only = TenantSettingsUpdate(rate_limit_ceiling=250)
    assert rate_only.rate_limit_ceiling == 250
    assert rate_only.timezone is None

    tz_only = TenantSettingsUpdate(timezone="UTC")
    assert tz_only.timezone == "UTC"

    admin = MagicMock(spec=User)
    admin.id = uuid.uuid4()
    admin.tenant_id = uuid.uuid4()
    admin.role = "admin"

    tenant = MagicMock(spec=Tenant)
    tenant.id = admin.tenant_id
    tenant.timezone = "UTC"

    settings = MagicMock(spec=TenantSettings)
    settings.tenant_id = admin.tenant_id
    settings.rate_limit_ceiling = 100
    settings.created_at = "2026-01-01T00:00:00+00:00"
    settings.updated_at = "2026-01-01T00:00:00+00:00"

    db = MagicMock()
    db.get.return_value = tenant

    with (
        patch("app.api.v1.tenant_settings.get_or_create_settings", return_value=settings),
        patch("app.api.v1.tenant_settings.create_audit_log") as mock_audit,
        patch("app.api.v1.tenant_settings.set_tenant_context"),
    ):
        result = update_tenant_settings(tz_only, db, admin)

    assert result["timezone"] == "UTC"
    assert tenant.timezone == "UTC"
    mock_audit.assert_called_once()


def test_get_current_tenant_returns_only_authenticated_tenant():
    user = MagicMock(spec=User)
    user.tenant_id = uuid.uuid4()
    tenant = MagicMock(spec=Tenant)
    tenant.id = user.tenant_id

    db = MagicMock()
    db.get.return_value = tenant
    assert get_current_tenant(db, user) is tenant
    db.get.assert_called_once_with(Tenant, user.tenant_id)


def test_node_execution_response_enrichment():
    node_exec = MagicMock(spec=NodeExecution)
    node_exec.id = uuid.uuid4()
    node_exec.execution_id = uuid.uuid4()
    node_exec.node_id = uuid.uuid4()
    node_exec.status = "completed"
    node_exec.input_data = {}
    node_exec.output_data = {"ok": True}
    node_exec.error_message = None
    node_exec.attempt_number = 1
    node_exec.started_at = None
    node_exec.completed_at = None

    db = MagicMock()
    db.execute.return_value.all.return_value = [(node_exec, "Human Approval", "task")]

    enriched = _fetch_enriched_node_executions(db, node_exec.execution_id)
    assert len(enriched) == 1
    assert enriched[0]["node_name"] == "Human Approval"
    assert enriched[0]["node_type"] == "task"

    parsed = NodeExecutionResponse.model_validate(enriched[0])
    assert parsed.node_name == "Human Approval"
    assert parsed.node_type == "task"
