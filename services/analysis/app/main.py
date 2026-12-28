import os
from secrets import compare_digest
from typing import Literal
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from .models import MarketSnapshot
from .strategies import analyze

for key, choices in {
    "TRADING_MODE": ("PAPER", "DEMO"),
    "START_PAUSED": ("true",),
    "EXECUTION_ADAPTER": ("SIMULATOR",),
    "ALLOW_LIVE_TRADING": ("false",),
    "LIVE_EXECUTION_COMPILED": ("false",),
    "APP_ENV": ("local",),
}.items():
    if os.getenv(key, choices[0]) not in choices:
        raise RuntimeError(f"Unsupported {key}")

app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)


class Health(BaseModel):
    source: Literal["SIMULATED"] = "SIMULATED"
    mode: Literal["PAPER"] = "PAPER"
    paused: Literal[True] = True


@app.get("/internal/v1/health")
def health() -> Health:
    return Health()


@app.get("/internal/v1/ready")
def ready() -> dict[str, bool]:
    return {"ready": True}


@app.post("/internal/v1/analyze")
async def evaluate(request: Request) -> JSONResponse:
    def reject(status: int, message: str) -> JSONResponse:
        return JSONResponse(
            {
                "code": f"HTTP_{status}",
                "message": message,
                "details": [],
                "correlationId": str(uuid4()),
            },
            status_code=status,
        )

    secret = os.getenv("ANALYSIS_READ_TOKEN", "")
    if len(secret) != 64 or not compare_digest(
        request.headers.get("authorization", "").encode(), ("Bearer " + secret).encode()
    ):
        return reject(401, "Worker credentials required")
    if (
        request.query_params
        or request.headers.get("content-type") != "application/json"
    ):
        return reject(422, "Expected a JSON snapshot only")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 262144:
            return reject(413, "Snapshot exceeds 256 KiB")
        data.extend(chunk)
    try:
        snapshot = MarketSnapshot.model_validate_json(data)
        return JSONResponse(analyze(snapshot).model_dump(mode="json"))
    except (ValueError, ArithmeticError):
        return reject(422, "Check snapshot scope, UTC history and availability")
