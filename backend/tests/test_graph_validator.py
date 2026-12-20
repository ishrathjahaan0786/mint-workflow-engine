from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.services.graph_validator import validate_workflow_graph


def node(key, node_type, config=None):
    return SimpleNamespace(
        node_key=key,
        node_type=node_type,
        config=config or {},
    )


def edge(source, target, branch="default"):
    return SimpleNamespace(
        source_node_key=source,
        target_node_key=target,
        branch_key=branch,
    )


def valid_graph():
    nodes = [
        node("trigger", "trigger"),
        node("condition", "condition", {
            "field": "amount",
            "operator": ">",
            "value": 100,
        }),
        node("task_true", "task", {"task_type": "approval"}),
        node("task_false", "task", {"task_type": "review"}),
    ]

    edges = [
        edge("trigger", "condition"),
        edge("condition", "task_true", "true"),
        edge("condition", "task_false", "false"),
    ]

    return nodes, edges


def test_valid_graph():
    nodes, edges = valid_graph()

    assert validate_workflow_graph(nodes, edges) is True


def test_empty_graph_rejected():
    with pytest.raises(HTTPException):
        validate_workflow_graph([], [])


def test_missing_trigger_rejected():
    nodes = [
        node("task", "task")
    ]

    with pytest.raises(HTTPException):
        validate_workflow_graph(nodes, [])


def test_multiple_triggers_rejected():
    nodes = [
        node("trigger1", "trigger"),
        node("trigger2", "trigger"),
    ]

    with pytest.raises(HTTPException):
        validate_workflow_graph(nodes, [])


def test_duplicate_node_keys_rejected():
    nodes = [
        node("trigger", "trigger"),
        node("trigger", "task"),
    ]

    with pytest.raises(HTTPException):
        validate_workflow_graph(nodes, [])


def test_invalid_condition_operator_rejected():
    nodes = [
        node("trigger", "trigger"),
        node("condition", "condition", {
            "field": "amount",
            "operator": "invalid",
            "value": 100,
        }),
    ]

    with pytest.raises(HTTPException):
        validate_workflow_graph(
            nodes,
            [edge("trigger", "condition")],
        )


def test_condition_requires_both_branches():
    nodes, _ = valid_graph()

    edges = [
        edge("trigger", "condition"),
        edge("condition", "task_true", "true"),
    ]

    with pytest.raises(HTTPException):
        validate_workflow_graph(nodes, edges)


def test_unknown_edge_target_rejected():
    nodes = [
        node("trigger", "trigger"),
    ]

    with pytest.raises(HTTPException):
        validate_workflow_graph(
            nodes,
            [edge("trigger", "missing")],
        )


def test_self_loop_rejected():
    nodes = [
        node("trigger", "trigger"),
        node("task", "task"),
    ]

    with pytest.raises(HTTPException):
        validate_workflow_graph(
            nodes,
            [
                edge("trigger", "task"),
                edge("task", "task", "completed"),
            ],
        )


def test_cycle_rejected():
    nodes = [
        node("trigger", "trigger"),
        node("task1", "task"),
        node("task2", "task"),
    ]

    edges = [
        edge("trigger", "task1"),
        edge("task1", "task2", "completed"),
        edge("task2", "task1", "completed"),
    ]

    with pytest.raises(HTTPException):
        validate_workflow_graph(nodes, edges)


def test_unreachable_node_rejected():
    nodes = [
        node("trigger", "trigger"),
        node("task1", "task"),
        node("task2", "task"),
    ]

    edges = [
        edge("trigger", "task1"),
    ]

    with pytest.raises(HTTPException):
        validate_workflow_graph(nodes, edges)


def test_invalid_task_default_branch_rejected():
    nodes = [
        node("trigger", "trigger"),
        node("task1", "task"),
        node("task2", "task"),
    ]

    edges = [
        edge("trigger", "task1"),
        edge("task1", "task2", "default"),
    ]

    with pytest.raises(HTTPException):
        validate_workflow_graph(nodes, edges)