from collections import defaultdict, deque

from fastapi import HTTPException


ALLOWED_NODE_TYPES = {
    "trigger",
    "condition",
    "webhook",
    "task",
}

ALLOWED_CONDITION_OPERATORS = {
    "==",
    "!=",
    ">",
    ">=",
    "<",
    "<=",
    "contains",
    "starts_with",
    "is_empty",
}

ALLOWED_BRANCHES = {
    "trigger": {"default"},
    "condition": {"true", "false"},
    "webhook": {"success", "failure"},
    "task": {"completed", "rejected"},
}


def fail(message: str):
    raise HTTPException(status_code=400, detail=message)


def get_value(obj, key, default=None):
    if isinstance(obj, dict):
        return obj.get(key, default)

    return getattr(obj, key, default)


def validate_condition_config(config):
    if not isinstance(config, dict):
        fail("Condition configuration must be an object")

    conditions = config.get("conditions")

    if conditions is None:
        conditions = [config]

    if not isinstance(conditions, list) or not conditions:
        fail("Condition must contain at least one condition")

    logic = str(
        config.get(
            "logic",
            config.get("logical_operator", "AND"),
        )
    ).upper()

    if logic not in {"AND", "OR"}:
        fail("Condition logic must be AND or OR")

    for condition in conditions:
        if not isinstance(condition, dict):
            fail("Each condition must be an object")

        field = condition.get("field")
        operator = condition.get("operator")

        if not isinstance(field, str) or not field.strip():
            fail("Condition field is required")

        if operator not in ALLOWED_CONDITION_OPERATORS:
            fail(f"Unsupported condition operator: {operator}")

        if operator != "is_empty" and "value" not in condition:
            fail(
                f"Condition operator {operator} requires a value"
            )


def validate_node_config(node):
    node_type = get_value(node, "node_type")
    config = get_value(node, "config", {})

    if not isinstance(config, dict):
        fail(f"Configuration for {node_type} must be an object")

    if node_type == "condition":
        validate_condition_config(config)

    elif node_type == "webhook":
        method = str(
            config.get("method", "POST")
        ).upper()

        if method not in {
            "GET", "POST", "PUT", "PATCH", "DELETE"
        }:
            fail("Unsupported outbound webhook HTTP method")

        url = config.get("url")

        if not isinstance(url, str) or not url.strip():
            fail("Webhook node requires a URL")

        timeout = config.get(
    "timeout_seconds",
    config.get("timeout", 15),
)

        if (
            not isinstance(timeout, (int, float))
            or isinstance(timeout, bool)
            or timeout <= 0
            or timeout > 60
        ):
            fail("Webhook timeout must be between 0 and 60 seconds")

    elif node_type == "task":
        task_type = config.get("task_type")

        if task_type is not None and (
            not isinstance(task_type, str) or not task_type.strip()
        ):
            fail("Task type must be a non-empty string")

    elif node_type == "trigger":
        if not isinstance(config, dict):
            fail("Trigger configuration must be an object")


def validate_workflow_graph(nodes, edges):
    if not nodes:
        fail("Workflow must contain at least one node")

    node_keys = [
        get_value(node, "node_key")
        for node in nodes
    ]

    if any(
        not isinstance(key, str) or not key.strip()
        for key in node_keys
    ):
        fail("Every node must have a valid node key")

    if len(node_keys) != len(set(node_keys)):
        fail("Node keys must be unique")

    node_map = {
        get_value(node, "node_key"): node
        for node in nodes
    }

    for node in nodes:
        node_type = get_value(node, "node_type")

        if node_type not in ALLOWED_NODE_TYPES:
            fail(f"Unsupported node type: {node_type}")

        validate_node_config(node)

    triggers = [
        node
        for node in nodes
        if get_value(node, "node_type") == "trigger"
    ]

    if len(triggers) != 1:
        fail("Workflow must contain exactly one trigger")

    trigger_key = get_value(triggers[0], "node_key")

    adjacency = defaultdict(list)
    incoming = defaultdict(int)
    outgoing_branches = defaultdict(set)

    for edge in edges:
        source = get_value(edge, "source_node_key")
        target = get_value(edge, "target_node_key")
        branch = get_value(edge, "branch_key", "default")

        if source not in node_map:
            fail("Edge references an unknown source node")

        if target not in node_map:
            fail("Edge references an unknown target node")

        if source == target:
            fail("A node cannot connect to itself")

        source_type = get_value(
            node_map[source],
            "node_type",
        )

        if branch not in ALLOWED_BRANCHES[source_type]:
            fail(
                f"Invalid branch '{branch}' for node type "
                f"'{source_type}'"
            )

        if branch in outgoing_branches[source]:
            fail(
                f"Duplicate '{branch}' branch from node '{source}'"
            )

        outgoing_branches[source].add(branch)

        adjacency[source].append(target)
        incoming[target] += 1

    if incoming[trigger_key] != 0:
        fail("Trigger node cannot have incoming edges")

    # A condition must define both outcomes.
    for node in nodes:
        key = get_value(node, "node_key")
        node_type = get_value(node, "node_type")
        branches = outgoing_branches[key]

        if node_type == "condition" and branches:
            if branches != {"true", "false"}:
                fail(
                    f"Condition node '{key}' must define "
                    "both true and false branches"
                )

        if node_type == "webhook" and branches:
            if branches - {"success", "failure"}:
                fail(f"Invalid webhook branches on node '{key}'")

        if node_type == "task" and branches:
            if branches - {"completed", "rejected"}:
                fail(f"Invalid task branches on node '{key}'")

    # Detect cycles using Kahn's topological sorting algorithm.
    indegree = {
        key: incoming[key]
        for key in node_keys
    }

    queue = deque(
        key
        for key in node_keys
        if indegree[key] == 0
    )

    visited_count = 0

    while queue:
        current = queue.popleft()
        visited_count += 1

        for target in adjacency[current]:
            indegree[target] -= 1

            if indegree[target] == 0:
                queue.append(target)

    if visited_count != len(node_keys):
        fail("Workflow graph cannot contain cycles")

    # Every node must be reachable from the trigger.
    reachable = set()
    queue = deque([trigger_key])

    while queue:
        current = queue.popleft()

        if current in reachable:
            continue

        reachable.add(current)

        for target in adjacency[current]:
            queue.append(target)

    unreachable = set(node_keys) - reachable

    if unreachable:
        fail(
            "Unreachable nodes detected: "
            + ", ".join(sorted(unreachable))
        )

    return True