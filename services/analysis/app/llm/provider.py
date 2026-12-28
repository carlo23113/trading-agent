import json
import os
from dataclasses import dataclass
from typing import Protocol

import httpx

from .prompts import PROMPT, SUMMARIES
from .tools import READS, SUBMIT, Context, scope, tools

MODEL = "gpt-5.4-mini-2026-03-17"
MOCK = "mock-selector-v1"


@dataclass(frozen=True)
class Reply:
    name: str
    arguments: str
    input_tokens: int = 0
    output_tokens: int = 0
    refused: bool = False


class Provider(Protocol):
    model: str

    async def next_call(self, ctx: Context, facts: dict[str, object]) -> Reply: ...


class Mock:
    model = MOCK

    async def next_call(self, ctx: Context, facts: dict[str, object]) -> Reply:
        for name in READS[:3]:
            if name not in facts:
                return Reply(name, json.dumps(scope(ctx, name)))
        c = ctx.candidates[0]
        return Reply(
            SUBMIT,
            json.dumps(
                {
                    "action": "SELECT",
                    "snapshotId": ctx.snapshotId,
                    "candidateId": c.candidateId,
                    "evidenceIds": c.evidenceIds,
                    "reasonCode": "SETUP_ELIGIBLE",
                    "summary": SUMMARIES["SETUP_ELIGIBLE"],
                }
            ),
        )


class Responses:
    model = MODEL

    def __init__(self, key: str, transport: httpx.AsyncBaseTransport | None = None):
        self._key = key
        self._transport = transport

    async def next_call(self, ctx: Context, facts: dict[str, object]) -> Reply:
        body: dict[str, object] = {
            "model": self.model,
            "instructions": PROMPT,
            "input": json.dumps(
                {
                    "snapshotId": ctx.snapshotId,
                    "macroSnapshotId": ctx.macroSnapshotId,
                    "facts": facts,
                }
            ),
            "store": False,
            "parallel_tool_calls": False,
            "tool_choice": "required",
            "tools": tools(ctx),
            "max_output_tokens": 512,
            "reasoning": {"effort": "none"},
        }
        return await self.request(body)

    async def request(self, body: dict[str, object]) -> Reply:
        if len(json.dumps(body).encode()) > 16384:
            raise ValueError("Input budget")
        async with httpx.AsyncClient(
            trust_env=False, transport=self._transport, follow_redirects=False
        ) as client:
            async with client.stream(
                "POST",
                "https://api.openai.com/v1/responses",
                headers={"Authorization": "Bearer " + self._key},
                json=body,
            ) as response:
                response.raise_for_status()
                raw = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(raw) + len(chunk) > 32768:
                        raise ValueError("Response budget")
                    raw.extend(chunk)
        result = json.loads(raw)
        usage = result["usage"]
        incoming, outgoing = usage["input_tokens"], usage["output_tokens"]
        output = result["output"]
        if (
            result["status"] != "completed"
            or len(output) != 1
            or output[0]["type"] != "function_call"
        ):
            return Reply("", "", incoming, outgoing, True)
        call = output[0]
        return Reply(call["name"], call["arguments"], incoming, outgoing)


def configured() -> Provider:
    provider = os.getenv("LLM_PROVIDER", "MOCK")
    model = os.getenv("LLM_MODEL", "")
    paid = os.getenv("LLM_ALLOW_PAID", "false")
    if provider == "MOCK" and model in ("", MOCK) and paid == "false":
        return Mock()
    if (
        provider == "OPENAI"
        and paid == "true"
        and os.getenv("CI") != "true"
        and os.getenv("FIXTURE_E2E") != "1"
        and model == MODEL
        and os.getenv("OPENAI_API_KEY", "").strip()
    ):
        return Responses(os.environ["OPENAI_API_KEY"])
    raise RuntimeError("Invalid provider configuration")
