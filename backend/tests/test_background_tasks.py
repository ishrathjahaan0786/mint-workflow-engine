from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.tasks import workflow_tasks, outbox_tasks


def session_factory(db):
    session_context = MagicMock()
    session_context.__enter__.return_value = db
    session_context.__exit__.return_value = False

    factory = MagicMock()
    factory.begin.return_value = session_context
    return factory


def result_with(value):
    result = MagicMock()
    result.scalar_one_or_none.return_value = value
    return result


TENANT_ID = "11111111-1111-1111-1111-111111111111"
EXECUTION_ID = "22222222-2222-2222-2222-222222222222"
EVENT_ID = "33333333-3333-3333-3333-333333333333"


# ============================================================
# WORKFLOW TASK TESTS
# ============================================================

def test_workflow_task_skips_already_running_execution():
    db = MagicMock()

    execution = SimpleNamespace(status="running")

    db.execute.return_value = result_with(execution)

    with (
        patch.object(workflow_tasks, "SessionLocal", session_factory(db)),
        patch.object(workflow_tasks, "set_tenant_context"),
        patch.object(workflow_tasks, "run_workflow") as run_workflow,
    ):
        result = workflow_tasks.execute_workflow_task.run(
            TENANT_ID, EXECUTION_ID
        )

    assert result == {"status": "running", "skipped": True}
    run_workflow.assert_not_called()


def test_workflow_task_returns_not_found():
    db = MagicMock()
    db.execute.return_value = result_with(None)

    with (
        patch.object(workflow_tasks, "SessionLocal", session_factory(db)),
        patch.object(workflow_tasks, "set_tenant_context"),
        patch.object(workflow_tasks, "run_workflow") as run_workflow,
    ):
        result = workflow_tasks.execute_workflow_task.run(
            TENANT_ID, EXECUTION_ID
        )

    assert result == {"status": "not_found"}
    run_workflow.assert_not_called()


def test_workflow_task_executes_queued_execution():
    db = MagicMock()

    execution = SimpleNamespace(
        status="queued",
        workflow_version_id="version-id",
        workflow_id="workflow-id",
        started_at=None,
    )

    version = SimpleNamespace(id="version-id")

    db.execute.side_effect = [
        result_with(execution),
        result_with(version),
    ]

    with (
        patch.object(workflow_tasks, "SessionLocal", session_factory(db)),
        patch.object(workflow_tasks, "set_tenant_context"),
        patch.object(workflow_tasks, "run_workflow") as run_workflow,
    ):
        result = workflow_tasks.execute_workflow_task.run(
            TENANT_ID, EXECUTION_ID
        )

    assert execution.status == "running"
    run_workflow.assert_called_once_with(db, execution, version)
    assert result["status"] == "running"


def test_workflow_task_fails_when_version_is_missing():
    db = MagicMock()

    execution = SimpleNamespace(
        status="queued",
        workflow_version_id="version-id",
        workflow_id="workflow-id",
        started_at=None,
        error_message=None,
        completed_at=None,
    )

    db.execute.side_effect = [
        result_with(execution),
        result_with(None),
    ]

    with (
        patch.object(workflow_tasks, "SessionLocal", session_factory(db)),
        patch.object(workflow_tasks, "set_tenant_context"),
        patch.object(workflow_tasks, "run_workflow") as run_workflow,
    ):
        result = workflow_tasks.execute_workflow_task.run(
            TENANT_ID, EXECUTION_ID
        )

    assert result["status"] == "failed"
    assert result["reason"] == "version_not_found"
    assert execution.status == "failed"
    run_workflow.assert_not_called()


# ============================================================
# OUTBOX TESTS
# ============================================================

def test_outbox_dispatches_claimed_event():
    db = MagicMock()

    event = {
        "id": EVENT_ID,
        "tenant_id": TENANT_ID,
        "execution_id": EXECUTION_ID,
        "attempts": 1,
    }

    claim_result = MagicMock()
    claim_result.mappings.return_value.all.return_value = [event]

    db.execute.return_value = claim_result

    with (
        patch.object(outbox_tasks, "SessionLocal", session_factory(db)),
        patch.object(outbox_tasks.celery_app, "send_task") as send_task,
    ):
        result = outbox_tasks.dispatch_outbox_events.run(batch_size=20)

    send_task.assert_called_once_with(
        "app.tasks.workflow_tasks.execute_workflow_task",
        args=[TENANT_ID, EXECUTION_ID],
        task_id=EVENT_ID,
    )

    assert result == {"dispatched": 1, "claimed": 1}
    assert db.execute.call_count == 2


def test_outbox_releases_event_when_publish_fails():
    db = MagicMock()

    event = {
        "id": EVENT_ID,
        "tenant_id": TENANT_ID,
        "execution_id": EXECUTION_ID,
        "attempts": 1,
    }

    claim_result = MagicMock()
    claim_result.mappings.return_value.all.return_value = [event]

    db.execute.return_value = claim_result

    with (
        patch.object(outbox_tasks, "SessionLocal", session_factory(db)),
        patch.object(
            outbox_tasks.celery_app,
            "send_task",
            side_effect=RuntimeError("Redis unavailable"),
        ),
    ):
        result = outbox_tasks.dispatch_outbox_events.run(batch_size=20)

    assert result == {"dispatched": 0, "claimed": 1}
    assert db.execute.call_count == 2

    release_params = db.execute.call_args_list[1].args[1]

    assert release_params["event_id"] == EVENT_ID
    assert release_params["retry_seconds"] == 5
    assert "Redis unavailable" in release_params["error"]


def test_outbox_handles_empty_queue():
    db = MagicMock()

    claim_result = MagicMock()
    claim_result.mappings.return_value.all.return_value = []

    db.execute.return_value = claim_result

    with patch.object(
        outbox_tasks, "SessionLocal", session_factory(db)
    ):
        result = outbox_tasks.dispatch_outbox_events.run(batch_size=20)

    assert result == {"dispatched": 0, "claimed": 0}
    db.execute.assert_called_once()
