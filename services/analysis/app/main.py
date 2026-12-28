import os
from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel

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
