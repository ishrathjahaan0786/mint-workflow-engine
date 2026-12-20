from unittest.mock import MagicMock, patch

import pytest

from app.services.webhook_service import (
    validate_webhook_url,
    render_template,
    execute_webhook,
)


def test_http_url_rejected():
    with pytest.raises(ValueError):
        validate_webhook_url("http://example.com")


def test_url_with_credentials_rejected():
    with pytest.raises(ValueError):
        validate_webhook_url(
            "https://user:password@example.com"
        )


def test_non_standard_port_rejected():
    with pytest.raises(ValueError):
        validate_webhook_url(
            "https://example.com:8443"
        )


def test_private_ip_rejected():
    fake_address = [
        (
            2,
            1,
            6,
            "",
            ("127.0.0.1", 443),
        )
    ]

    with patch(
        "app.services.webhook_service.socket.getaddrinfo",
        return_value=fake_address,
    ):
        with pytest.raises(ValueError):
            validate_webhook_url("https://example.com")


def test_template_string():
    result = render_template(
        "Hello {{name}}",
        {"name": "Ishu"},
    )

    assert result == "Hello Ishu"


def test_nested_template():
    result = render_template(
        {
            "customer": {
                "name": "{{name}}"
            },
            "items": ["{{item}}"],
        },
        {
            "name": "Ishu",
            "item": "Laptop",
        },
    )

    assert result == {
        "customer": {"name": "Ishu"},
        "items": ["Laptop"],
    }


def test_unsupported_method():
    result = execute_webhook(
        {
            "method": "TRACE",
            "url": "https://example.com",
        },
        {},
    )

    assert result["success"] is False
    assert "Unsupported HTTP method" in result["error"]


@patch("app.services.webhook_service.validate_webhook_url")
@patch("app.services.webhook_service.httpx.Client")
def test_successful_webhook(
    mock_client_class,
    mock_validate_url,
):
    mock_response = MagicMock()
    mock_response.is_success = True
    mock_response.status_code = 200
    mock_response.json.return_value = {"ok": True}

    mock_client = MagicMock()
    mock_client.request.return_value = mock_response

    mock_client_class.return_value.__enter__.return_value = (
        mock_client
    )

    result = execute_webhook(
        {
            "method": "POST",
            "url": "https://example.com",
            "body": {"amount": "{{amount}}"},
            "retries": 0,
        },
        {"amount": 1500},
    )

    assert result["success"] is True
    assert result["status_code"] == 200
    assert result["attempts"] == 1

    mock_validate_url.assert_called_once()


@patch("app.services.webhook_service.validate_webhook_url")
@patch("app.services.webhook_service.httpx.Client")
@patch("app.services.webhook_service.time.sleep")
def test_webhook_retries_failed_request(
    mock_sleep,
    mock_client_class,
    mock_validate_url,
):
    mock_response = MagicMock()
    mock_response.is_success = False
    mock_response.status_code = 500
    mock_response.json.return_value = {"error": "failed"}

    mock_client = MagicMock()
    mock_client.request.return_value = mock_response

    mock_client_class.return_value.__enter__.return_value = (
        mock_client
    )

    result = execute_webhook(
        {
            "method": "POST",
            "url": "https://example.com",
            "retries": 2,
        },
        {},
    )

    assert result["success"] is False
    assert result["attempts"] == 3
    assert mock_client.request.call_count == 3