from types import SimpleNamespace

import pytest

from app.services.execution_service import select_next_node


def edge(branch):
    return SimpleNamespace(branch_key=branch)


def test_no_candidates_returns_none():
    assert select_next_node("trigger", {}, []) is None


def test_trigger_selects_default():
    default = edge("default")

    result = select_next_node("trigger", {}, [default])

    assert result is default


@pytest.mark.parametrize(
    "result,expected_branch",
    [
        (True, "true"),
        (False, "false"),
    ],
)
def test_condition_branch_selection(result, expected_branch):
    expected = edge(expected_branch)

    selected = select_next_node(
        "condition",
        {"result": result},
        [edge("true"), edge("false")],
    )

    assert selected.branch_key == expected.branch_key


@pytest.mark.parametrize(
    "success,expected_branch",
    [
        (True, "success"),
        (False, "failure"),
    ],
)
def test_webhook_branch_selection(success, expected_branch):
    selected = select_next_node(
        "webhook",
        {"success": success},
        [edge("success"), edge("failure")],
    )

    assert selected.branch_key == expected_branch


def test_task_completed_branch():
    selected = select_next_node(
        "task",
        {"decision": "completed"},
        [edge("completed"), edge("rejected")],
    )

    assert selected.branch_key == "completed"


def test_task_rejected_branch():
    selected = select_next_node(
        "task",
        {"decision": "rejected"},
        [edge("completed"), edge("rejected")],
    )

    assert selected.branch_key == "rejected"


def test_task_completed_uses_default_fallback():
    selected = select_next_node(
        "task",
        {"decision": "completed"},
        [edge("default")],
    )

    assert selected.branch_key == "default"


def test_task_rejected_does_not_use_default_fallback():
    selected = select_next_node(
        "task",
        {"decision": "rejected"},
        [edge("default")],
    )

    assert selected is None


def test_missing_branch_returns_none():
    selected = select_next_node(
        "condition",
        {"result": True},
        [edge("false")],
    )

    assert selected is None


def test_duplicate_selected_branches_raise_error():
    with pytest.raises(ValueError, match="Multiple outgoing edges"):
        select_next_node(
            "condition",
            {"result": True},
            [edge("true"), edge("true")],
        )


def test_duplicate_default_fallback_raises_error():
    with pytest.raises(ValueError, match="Multiple default edges"):
        select_next_node(
            "task",
            {"decision": "completed"},
            [edge("default"), edge("default")],
        )
