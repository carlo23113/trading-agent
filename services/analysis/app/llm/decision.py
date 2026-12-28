import asyncio
import json
from decimal import Decimal
from time import monotonic
from typing import Any

from ..models import Frozen, digest, moment
from .prompts import VERSION
from .provider import MOCK, Provider
from .tools import READS, SUBMIT, Context, Decision, read, wait


class Trace(Frozen):
    toolName: str
    argsHash: str
    resultHash: str
    latencyMs: int


class Result(Frozen):
    runId: str
    modelId: str
    promptVersion: str = VERSION
    schemaVersion: str = "1.0.0"
    decision: Decision
    errorCode: str | None
    calls: tuple[Trace, ...]
    modelCalls: int
    inputTokens: int
    outputTokens: int
    costEstimateUsd: str | None


def unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("Duplicate JSON key")
    return data


async def decide(
    ctx: Context, provider: Provider, timeout_ms: int = 10000, max_calls: int = 5
) -> Result:
    calls: list[Trace] = []
    facts: dict[str, object] = {}
    attempts = incoming = outgoing = 0

    def estimate_cost(inputs: int, outputs: int) -> Decimal:
        return (inputs * Decimal("0.75") + outputs * Decimal("4.50")) / 1000000

    def finish(error: str | None, decision: Decision | None = None) -> Result:
        estimate = None
        if provider.model == MOCK or not attempts:
            estimate = "0"
        elif not error:
            estimate = format(estimate_cost(incoming, outgoing), "f")
        return Result(
            runId=ctx.runId,
            modelId=provider.model,
            decision=decision or wait(ctx),
            errorCode=error,
            calls=tuple(calls),
            modelCalls=attempts,
            inputTokens=incoming,
            outputTokens=outgoing,
            costEstimateUsd=estimate,
        )

    if not 1 <= timeout_ms <= 10000 or not 1 <= max_calls <= 5:
        return finish("INVALID_LIMITS")
    if (
        ctx.riskFlag != "CLEAR"
        or not ctx.fresh
        or not ctx.strategyEnabled
        or not ctx.candidates
    ):
        return finish("INELIGIBLE")
    ttl = (moment(ctx.candidates[0].expiresAt) - moment(ctx.asOf)).total_seconds()
    if ttl <= 0:
        return finish("EXPIRED")
    budget = min(timeout_ms / 1000, ttl)
    deadline = monotonic() + budget
    try:
        async with asyncio.timeout(budget):
            for _ in range(max_calls):
                # Reserve the next full token allowance before requesting it.
                if provider.model != MOCK and estimate_cost(
                    incoming + 16384, outgoing + 512
                ) > Decimal("0.06"):
                    return finish("TOKEN_LIMIT")
                attempts += 1
                reply = await provider.next_call(ctx, dict(facts))
                if monotonic() >= deadline:
                    return finish("TIMEOUT")
                if not all(
                    type(t) is int and t >= 0
                    for t in [reply.input_tokens, reply.output_tokens]
                ):
                    return finish("INVALID_USAGE")
                incoming += reply.input_tokens
                outgoing += reply.output_tokens
                if reply.input_tokens > 16384 or reply.output_tokens > 512:
                    return finish("TOKEN_LIMIT")
                if reply.refused:
                    return finish("REFUSAL")
                name = reply.name
                if name not in (*READS, SUBMIT):
                    return finish("FORBIDDEN_TOOL")
                if name in facts:
                    return finish("REPEATED_TOOL")
                if len(reply.arguments.encode()) > 4096:
                    return finish("RESPONSE_LIMIT")
                started = monotonic()
                args = json.loads(reply.arguments, object_pairs_hook=unique)
                if not isinstance(args, dict):
                    raise ValueError("Invalid arguments")
                decision = None
                value: object
                if name == SUBMIT:
                    decision = Decision.model_validate_json(reply.arguments)
                    decision.check(ctx)
                    if (
                        decision.action == "SELECT"
                        and not set(READS[:3]) <= facts.keys()
                    ):
                        raise ValueError("Missing context")
                    value = {"validated": True}
                else:
                    value = read(ctx, name, args)
                    facts[name] = value
                calls.append(
                    Trace(
                        toolName=name,
                        argsHash=digest(args),
                        resultHash=digest(value),
                        latencyMs=int((monotonic() - started) * 1000),
                    )
                )
                if monotonic() >= deadline:
                    return finish("TIMEOUT")
                if decision:
                    return finish(None, decision)
        return finish("TOOL_LIMIT")
    except TimeoutError:
        return finish("TIMEOUT")
    except (ValueError, TypeError, KeyError):
        return finish("INVALID_RESPONSE")
    except Exception:
        return finish("PROVIDER_FAILURE")
