"""Offline only. One response per isolated observation, with no provider configuration."""

import asyncio
import json
import sys

from .llm.decision import decide
from .llm.provider import Mock
from .llm.tools import Context
from .models import MarketSnapshot, digest
from .strategies import analyze


def evaluate(line: bytes, mock: bool) -> str:
    if not mock:
        return analyze(MarketSnapshot.model_validate_json(line)).model_dump_json()
    context = Context.model_validate_json(line)
    if digest(context.model_dump(mode="json", exclude={"runId"})) != context.runId:
        raise ValueError("Request mismatch")
    result = asyncio.run(decide(context, Mock())).model_dump(mode="json")
    for call in result["calls"]:
        call["latencyMs"] = 0
    return json.dumps(result)


if __name__ == "__main__":
    for row in sys.stdin.buffer:
        if len(row) > 262144:
            raise ValueError("Oversized window")
        print(evaluate(row, sys.argv[1:] == ["mock"]))
