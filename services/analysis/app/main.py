import os
from secrets import compare_digest
from typing import Literal
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from .demo import DemoSnapshot, research
from .demo_summary import DemoSummary
from .llm.decision import decide
from .llm.provider import configured
from .llm.tools import Context
from .models import MarketSnapshot, digest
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

provider = configured()
demo_summary = DemoSummary(provider)
timeout_ms = int(os.getenv("LLM_TIMEOUT_MS", "10000"))
max_calls = int(os.getenv("LLM_MAX_TOOL_CALLS", "5"))
if not 1 <= timeout_ms <= 10000 or not 1 <= max_calls <= 5:
    raise RuntimeError("Invalid model bounds")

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


@app.post("/internal/v1/demo-research")
@app.post("/internal/v1/decide")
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
        if request.url.path == "/internal/v1/demo-research":
            report = research(DemoSnapshot.model_validate_json(data))
            return JSONResponse(
                {
                    **report.model_dump(mode="json"),
                    "summary": (await demo_summary.run(report)).model_dump(mode="json"),
                }
            )
        if request.url.path == "/internal/v1/decide":
            ctx = Context.model_validate_json(data)
            if ctx.runId != digest(ctx.model_dump(mode="json", exclude={"runId"})):
                return reject(422, "Run mismatch")
            result = await decide(ctx, provider, timeout_ms, max_calls)
            return JSONResponse(result.model_dump(mode="json"))
        snapshot = MarketSnapshot.model_validate_json(data)
        return JSONResponse(analyze(snapshot).model_dump(mode="json"))
    except (ValueError, ArithmeticError):
        return reject(422, "Check snapshot scope, UTC history and availability")
