"""Offline mock run against the synthetic positive strategy vector."""

import asyncio
import json
import sys
from pathlib import Path

from ..models import digest
from .decision import decide
from .provider import Mock
from .tools import Context


def sample() -> Context:
    fixture = (
        Path(__file__).resolve().parents[4] / "packages/test-fixtures/strategy.json"
    )
    vector = json.loads(fixture.read_text())[0]
    data = dict(
        snapshotId=vector["snapshotId"],
        macroSnapshotId=digest("synthetic-clear"),
        mode="PAPER",
        source="SIMULATED",
        asOf=vector["asOf"],
        quoteAt="2026-12-01T14:05:01Z",
        bid="99.99",
        ask="100.01",
        fresh=True,
        strategyEnabled=True,
        riskFlag="CLEAR",
        events=[],
        evidence=[
            {k: e[k] for k in ("id", "value", "availableAt")}
            for e in vector["evidence"]
        ],
        candidates=vector["candidates"],
    )
    return Context.model_validate_json(json.dumps({**data, "runId": digest(data)}))


if __name__ == "__main__":
    context = (
        Context.model_validate_json(sys.stdin.buffer.read(32769))
        if sys.argv[1:] == ["--stdin"]
        else sample()
    )
    if context.runId != digest(context.model_dump(mode="json", exclude={"runId"})):
        raise ValueError("Invalid context hash")
    print(asyncio.run(decide(context, Mock())).model_dump_json(indent=2))
