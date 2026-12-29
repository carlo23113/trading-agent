import importlib
import os
import ssl
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from secrets import compare_digest
from time import time_ns
from typing import Annotated, Literal, Any
from uuid import uuid4

import uvicorn
from fastapi import FastAPI, Header, Query, Request
from fastapi.responses import JSONResponse
from .adapter import DemoReads, DiagnosticError, Identity, Reason


def failure(status: int, reason: Reason | None = None) -> JSONResponse:
    message = {
        401: "Client identity required",
        422: "Check query parameters",
        503: "Verify demo terminal, symbol and data freshness",
    }
    return JSONResponse(
        {
            "code": f"HTTP_{status}",
            "message": message[status],
            "details": [reason.value] if reason is not None else [],
            "correlationId": str(uuid4()),
        },
        status,
    )


def create_app(reader: DemoReads, token: str) -> FastAPI:
    if len(token) < 32 or not token.isascii():
        raise ValueError("Private service key required")
    app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)

    @app.get("/internal/v1/{kind}")
    def get(
        request: Request,
        kind: Literal[
            "health", "account", "instruments", "quotes", "bars", "demo-check"
        ],
        authorization: Annotated[str, Header()] = "",
        tf: Literal["M5", "M15", "H1", "H4"] = "M5",
        count: Annotated[int, Query(ge=1, le=64)] = 48,
    ) -> Any:
        if not compare_digest(authorization.encode(), ("Bearer " + token).encode()):
            return failure(401)
        keys = [k for k, _ in request.query_params.multi_items()]
        if (
            len(keys) != len(set(keys))
            or set(keys) - ({"tf", "count"} if kind == "bars" else set())
            or request.headers.get("content-length", "0") != "0"
            or "transfer-encoding" in request.headers
        ):
            return failure(422)
        if kind == "health":
            return {"mode": "DEMO", "readOnly": True}
        try:
            return reader.read(kind, tf, count)
        except DiagnosticError as exc:
            return failure(503, exc.reason if kind == "demo-check" else None)
        except PermissionError:
            return failure(503, Reason.IDENTITY if kind == "demo-check" else None)
        except Exception:
            return failure(503)

    return app


@contextmanager
def connected_terminal() -> Iterator[DemoReads]:
    env = os.environ
    if (
        sys.platform != "win32"
        or env.get("MT5_PASSWORD")
        or env.get("MT5_READ_ONLY") != "true"
        or any(
            env.get(key, "false") != "false"
            for key in ["ALLOW_LIVE_TRADING", "LIVE_EXECUTION_COMPILED"]
        )
    ):
        raise RuntimeError("Disabled outside dedicated Windows demo setup")
    expected = Identity.model_validate(
        {
            "login": env["MT5_EXPECTED_DEMO_ACCOUNT"],
            "server": env["MT5_EXPECTED_DEMO_SERVER"],
            "mode": env["TRADING_MODE"],
            "symbol": env["MT5_SYMBOL"],
        }
    )
    path = Path(env["MT5_TERMINAL_PATH"])
    if (
        not path.is_absolute()
        or not path.is_file()
        or path.name.lower() != "terminal64.exe"
    ):
        raise RuntimeError("Expected terminal required")
    mt = importlib.import_module("MetaTrader5")
    reader = DemoReads(mt, expected, lambda: time_ns() // 1000000)
    try:
        if not mt.initialize(
            str(path), login=expected.login, server=expected.server, timeout=5000
        ):
            raise DiagnosticError(Reason.INIT)
    except Exception:
        raise DiagnosticError(Reason.INIT) from None
    try:
        try:
            reader.verify()
        except PermissionError:
            raise DiagnosticError(Reason.IDENTITY) from None
        yield reader
    finally:
        mt.shutdown()


@contextmanager
def connected_reader() -> Iterator[FastAPI]:
    token = os.environ["BRIDGE_READER_TOKEN"]
    if len(token) < 32 or not token.isascii():
        raise RuntimeError("Private service key required")
    with connected_terminal() as reader:
        yield create_app(reader, token)


def serve() -> None:
    cert, key, ca = (
        os.environ[k] for k in ["BRIDGE_CERT", "BRIDGE_KEY", "BRIDGE_CLIENT_CA"]
    )
    with connected_reader() as app:
        uvicorn.run(
            app,
            host="127.0.0.1",
            port=8443,
            ssl_certfile=cert,
            ssl_keyfile=key,
            ssl_ca_certs=ca,
            ssl_cert_reqs=ssl.CERT_REQUIRED,
            access_log=False,
            proxy_headers=False,
        )


if __name__ == "__main__":
    serve()
