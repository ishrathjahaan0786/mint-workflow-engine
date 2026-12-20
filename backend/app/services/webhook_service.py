import ipaddress
import socket
import time

from urllib.parse import urlparse

import httpx


ALLOWED_METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE"}


def validate_webhook_url(url: str):
    parsed = urlparse(url)

    if parsed.scheme != "https":
        raise ValueError("Webhook URLs must use HTTPS")

    if not parsed.hostname:
        raise ValueError("Invalid webhook URL")

    if parsed.username or parsed.password:
        raise ValueError("Credentials in webhook URLs are not allowed")

    if parsed.port not in (None, 443):
        raise ValueError("Only HTTPS port 443 is permitted")

    try:
        addresses = socket.getaddrinfo(
            parsed.hostname,
            443,
            type=socket.SOCK_STREAM,
        )

        if not addresses:
            raise ValueError("Hostname did not resolve")

        for address in addresses:
            ip = ipaddress.ip_address(address[4][0])

            if not ip.is_global:
                raise ValueError(
                    "Webhook URL resolves to a non-public address"
                )

    except socket.gaierror:
        raise ValueError("Unable to resolve webhook hostname")


def render_template(value, context):
    if isinstance(value, str):
        for key, replacement in context.items():
            value = value.replace(
                "{{" + key + "}}",
                str(replacement),
            )

        return value

    if isinstance(value, dict):
        return {
            key: render_template(item, context)
            for key, item in value.items()
        }

    if isinstance(value, list):
        return [
            render_template(item, context)
            for item in value
        ]

    return value


def execute_webhook(config: dict, context: dict):

    method = str(
        config.get("method", "POST")
    ).upper()

    retries = min(
        max(int(config.get("retries", 2)), 0),
        3,
    )

    attempts = 0

    try:
        if method not in ALLOWED_METHODS:
            raise ValueError("Unsupported HTTP method")

        url = render_template(
            config.get("url", ""),
            context,
        )

        validate_webhook_url(url)

        headers = render_template(
            config.get("headers", {}),
            context,
        )

        body = render_template(
            config.get("body", {}),
            context,
        )

        if not isinstance(headers, dict):
            raise ValueError("Webhook headers must be an object")

        timeout = min(
            max(float(config.get("timeout_seconds", 10)), 1),
            30,
        )

        last_error = None

        for attempt in range(retries + 1):
            attempts += 1

            try:
                with httpx.Client(
                    timeout=timeout,
                    follow_redirects=False,
                    trust_env=False,
                ) as client:

                    response = client.request(
                        method=method,
                        url=url,
                        headers=headers,
                        json=body if method != "GET" else None,
                        params=body if method == "GET" else None,
                    )

                try:
                    response_data = response.json()
                except ValueError:
                    response_data = {
                        "text": response.text[:5000]
                    }

                if response.is_success:
                    return {
                        "success": True,
                        "status_code": response.status_code,
                        "response": response_data,
                        "attempts": attempts,
                    }

                last_error = (
                    f"HTTP {response.status_code}: "
                    f"{str(response_data)[:1000]}"
                )

            except httpx.HTTPError as exc:
                last_error = str(exc)

            if attempt < retries:
                time.sleep(min(2 ** attempt, 4))

        return {
            "success": False,
            "status_code": None,
            "response": {},
            "error": last_error or "Webhook request failed",
            "attempts": attempts,
        }

    except Exception as exc:
        return {
            "success": False,
            "status_code": None,
            "response": {},
            "error": str(exc)[:2000],
            "attempts": attempts,
        }