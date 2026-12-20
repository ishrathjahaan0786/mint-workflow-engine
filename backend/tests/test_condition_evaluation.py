import pytest

from app.services.execution_service import (
    evaluate_single_condition,
    evaluate_condition,
    get_context_value,
)


@pytest.fixture
def context():
    return {
        "amount": 1500,
        "customer": {
            "name": "Ishu",
            "email": "ishu@example.com",
        },
        "status": "approved",
        "tags": ["urgent", "finance"],
        "empty": "",
    }


@pytest.mark.parametrize(
    "field,operator,value,expected",
    [
        ("amount", "==", 1500, True),
        ("amount", "!=", 1000, True),
        ("amount", ">", 1000, True),
        ("amount", ">=", 1500, True),
        ("amount", "<", 2000, True),
        ("amount", "<=", 1500, True),
        ("tags", "contains", "urgent", True),
        ("status", "starts_with", "app", True),
        ("empty", "is_empty", None, True),
    ],
)
def test_condition_operators(
    context, field, operator, value, expected
):
    condition = {
        "field": field,
        "operator": operator,
        "value": value,
    }

    assert evaluate_single_condition(
        condition, context
    ) is expected


def test_nested_context_value(context):
    assert get_context_value(
        context, "customer.email"
    ) == "ishu@example.com"


def test_missing_nested_value(context):
    assert get_context_value(
        context, "customer.phone"
    ) is None


def test_and_condition(context):
    config = {
        "logic": "AND",
        "conditions": [
            {
                "field": "amount",
                "operator": ">",
                "value": 1000,
            },
            {
                "field": "status",
                "operator": "==",
                "value": "approved",
            },
        ],
    }

    assert evaluate_condition(config, context) is True


def test_or_condition(context):
    config = {
        "logic": "OR",
        "conditions": [
            {
                "field": "amount",
                "operator": "<",
                "value": 1000,
            },
            {
                "field": "status",
                "operator": "==",
                "value": "approved",
            },
        ],
    }

    assert evaluate_condition(config, context) is True


def test_and_condition_false(context):
    config = {
        "logic": "AND",
        "conditions": [
            {
                "field": "amount",
                "operator": ">",
                "value": 1000,
            },
            {
                "field": "status",
                "operator": "==",
                "value": "rejected",
            },
        ],
    }

    assert evaluate_condition(config, context) is False


def test_invalid_logic_rejected(context):
    with pytest.raises(ValueError):
        evaluate_condition(
            {
                "logic": "XOR",
                "field": "amount",
                "operator": ">",
                "value": 100,
            },
            context,
        )


def test_empty_conditions_rejected(context):
    with pytest.raises(ValueError):
        evaluate_condition(
            {"conditions": []},
            context,
        )
