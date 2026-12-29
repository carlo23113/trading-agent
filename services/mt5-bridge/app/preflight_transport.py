"""Loopback-only preflight transport. No signer, execution client or entry point."""

import http.client
import json
import ssl
from pathlib import Path

import uvicorn
from pydantic import BaseModel, ConfigDict
from typing import Literal

from .commands import Price, unique
from .execution import DemoExecutor
from .private_api import executor_app


class Estimate(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)
    loss: Price
    reward: Price
    margin: Price
    price: Price
    equity: Price


class Checked(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)
    state: Literal["CHECKED"]
    estimate: Estimate


def preflight_server(engine: DemoExecutor, token: str, root: Path) -> uvicorn.Server:
    config = uvicorn.Config(
        executor_app(engine, token, preflight_only=True),
        host="127.0.0.1",
        port=0,
        proxy_headers=False,
        access_log=False,
        log_config=None,
        server_header=False,
        ws="none",
        http="h11",
        timeout_keep_alive=1,
        timeout_graceful_shutdown=5,
        ssl_cert_reqs=ssl.CERT_REQUIRED,
        ssl_ca_certs=str(root / "ca.pem"),
        ssl_certfile=str(root / "server.pem"),
        ssl_keyfile=str(root / "server.key"),
    )
    config.load()
    if (
        not isinstance(config.ssl, ssl.SSLContext)
        or config.ssl.verify_mode != ssl.CERT_REQUIRED
    ):
        raise RuntimeError("Client certificates required")
    config.ssl.minimum_version = ssl.TLSVersion.TLSv1_2
    return uvicorn.Server(config)


def preflight(
    root: Path, port: int, token: str, body: bytes, signature: str
) -> Checked:
    """Send an already signed request once. No redirect, fallback or retry."""
    if not 1 <= port <= 65535 or not 1 <= len(body) <= 8192:
        raise ValueError("Invalid preflight request")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_verify_locations(root / "ca.pem")
    context.load_cert_chain(root / "client.pem", root / "client.key")
    client = http.client.HTTPSConnection("127.0.0.1", port, context=context, timeout=3)
    try:
        client.request(
            "POST",
            "/internal/v1/preflight",
            body,
            {
                "Authorization": "Bearer " + token,
                "Content-Type": "application/json",
                "X-Executor-Signature": signature,
                "Connection": "close",
            },
        )
        response = client.getresponse()
        if (
            response.status != 200
            or response.getheader("Content-Type") != "application/json"
            or response.getheader("Cache-Control") != "no-store"
            or response.getheader("Content-Encoding") is not None
            or response.getheader("Transfer-Encoding") is not None
            or response.length is None
            or not 1 <= response.length <= 8192
        ):
            raise PermissionError("Preflight unavailable")
        return Checked.model_validate(
            json.loads(response.read(), object_pairs_hook=unique)
        )
    finally:
        client.close()
