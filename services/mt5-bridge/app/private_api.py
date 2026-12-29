"""Private executor factory. No public mount, startup lease or remote start route."""

from secrets import compare_digest
from typing import Any

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from .execution import DemoExecutor
from .main import failure


def executor_app(
    engine: DemoExecutor, token: str, *, preflight_only: bool = False
) -> FastAPI:
    if (
        len(token) < 32
        or not token.isascii()
        or not token.isprintable()
        or token.strip() != token
    ):
        raise ValueError("Separate executor credential required")
    app = FastAPI(
        openapi_url=None, docs_url=None, redoc_url=None, redirect_slashes=False
    )

    @app.post("/internal/v1/{action}")
    async def submit(action: str, request: Request) -> Any:
        if request.scope.get("scheme") != "https":
            return failure(401)
        if preflight_only and action != "preflight":
            return failure(401)
        headers = request.headers
        if any(
            name == "forwarded"
            or name.startswith(("x-forwarded-", "x-ssl-", "x-client-cert"))
            for name in headers
        ):
            return failure(401)
        if len(headers.getlist("authorization")) != 1 or not compare_digest(
            headers.get("authorization", "").encode(), ("Bearer " + token).encode()
        ):
            return failure(401)
        if (
            action not in ("preflight", "execute", "reconcile")
            or request.query_params
            or headers.getlist("content-type") != ["application/json"]
            or "transfer-encoding" in headers
            or "content-encoding" in headers
            or len(headers.getlist("content-length")) != 1
            or len(headers.getlist("x-executor-signature")) != 1
        ):
            return failure(422)
        length = headers["content-length"]
        if (
            not length.isascii()
            or len(length) > 4
            or not length.isdigit()
            or not 1 <= int(length) <= 8192
        ):
            return failure(422)
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > int(length):
                return failure(422)
            body.extend(chunk)
        if len(body) != int(length):
            return failure(422)
        try:
            result = await run_in_threadpool(
                engine.handle, bytes(body), headers["x-executor-signature"], action
            )
            return JSONResponse(result, headers={"Cache-Control": "no-store"})
        except PermissionError:
            return failure(401)
        except ValueError:
            return failure(422)
        except Exception:
            return failure(503)

    return app
