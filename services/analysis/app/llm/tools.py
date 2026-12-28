from decimal import Decimal
from typing import Annotated, Any, Literal, Self

from pydantic import Field, model_validator

from ..models import Candidate, Frozen, Hash, Price, Utc, moment
from .prompts import SUMMARIES


class Fact(Frozen):
    id: Literal[
        "H1_EMA",
        "H1_SLOPE",
        "H4_EMA",
        "H4_SLOPE",
        "M15_PRIOR_EMA",
        "M15_PULLBACK",
        "M5_BODY",
        "M5_ATR",
        "M5_SWING_LOW",
        "M5_SWING_HIGH",
    ]
    value: Annotated[
        str, Field(pattern=r"^(TOUCH|MISS|-?(0|[1-9]\d{0,13})(\.\d{1,10})?)$")
    ]
    availableAt: Utc


class Event(Frozen):
    eventType: Literal[
        "CPI", "PPI", "EMPLOYMENT", "GDP", "PCE", "FOMC_DECISION", "FOMC_PRESS"
    ]
    scheduledAt: Utc
    observedAt: Utc
    status: Literal["SCHEDULED", "RELEASED", "REVISED", "CANCELLED"]
    surprise: Annotated[str, Field(pattern=r"^-?\d{1,14}(\.\d{1,10})?$")] | None


class Context(Frozen):
    runId: Hash
    snapshotId: Hash
    macroSnapshotId: Hash
    mode: Literal["PAPER"]
    source: Literal["SIMULATED"]
    asOf: Utc
    quoteAt: Utc
    bid: Price
    ask: Price
    riskFlag: Literal["BLOCK", "CLEAR"]
    fresh: bool
    strategyEnabled: bool
    evidence: tuple[Fact, ...] = Field(max_length=10)
    events: tuple[Event, ...] = Field(max_length=16)
    candidates: tuple[Candidate, ...] = Field(max_length=1)

    @model_validator(mode="after")
    def scope(self) -> Self:
        now = moment(self.asOf)
        ids = {e.id for e in self.evidence}
        if (
            len(ids) != len(self.evidence)
            or any(moment(e.availableAt) > now for e in self.evidence)
            or any(moment(v.observedAt) > now for v in self.events)
        ):
            raise ValueError("Unavailable evidence")
        if (
            not 0 < Decimal(self.bid) <= Decimal(self.ask)
            or not 0 <= (now - moment(self.quoteAt)).total_seconds() <= 3
        ):
            raise ValueError("Invalid quote")
        for c in self.candidates:
            lo, hi, sl, tp = map(
                Decimal, [c.entryMin, c.entryMax, c.stopLoss, c.takeProfit]
            )
            valid = sl < lo <= hi < tp if c.side == "BUY" else tp < lo <= hi < sl
            if (
                not valid
                or min(sl, tp) <= 0
                or c.snapshotId != self.snapshotId
                or not c.evidenceIds
                or len(set(c.evidenceIds)) != len(c.evidenceIds)
                or not set(c.evidenceIds) <= ids
            ):
                raise ValueError("Unbound candidate")
        return self


class Decision(Frozen):
    action: Literal["SELECT", "WAIT"]
    snapshotId: Hash
    candidateId: Hash | None
    evidenceIds: tuple[str, ...] = Field(max_length=10)
    reasonCode: Literal[
        "SETUP_ELIGIBLE", "CONFLICT", "DATA_UNAVAILABLE", "NO_SETUP", "NEWS_RISK"
    ]
    summary: str = Field(min_length=1, max_length=500)

    def check(self, ctx: Context) -> None:
        if (
            self.snapshotId != ctx.snapshotId
            or self.summary != SUMMARIES[self.reasonCode]
            or len(set(self.evidenceIds)) != len(self.evidenceIds)
        ):
            raise ValueError("Unknown decision evidence")
        if self.action == "WAIT":
            if (
                self.candidateId is not None
                or self.reasonCode == "SETUP_ELIGIBLE"
                or self.evidenceIds
            ):
                raise ValueError("Invalid WAIT")
        elif (
            self.reasonCode != "SETUP_ELIGIBLE"
            or not self.evidenceIds
            or not any(
                self.candidateId == c.candidateId
                and set(self.evidenceIds) <= set(c.evidenceIds)
                for c in ctx.candidates
            )
        ):
            raise ValueError("Invalid selection")


def wait(ctx: Context) -> Decision:
    return Decision(
        action="WAIT",
        snapshotId=ctx.snapshotId,
        candidateId=None,
        evidenceIds=(),
        reasonCode="DATA_UNAVAILABLE",
        summary=SUMMARIES["DATA_UNAVAILABLE"],
    )


READS = (
    "get_market_snapshot",
    "get_strategy_candidates",
    "get_macro_context",
    "get_exposure_summary",
    "get_strategy_stats",
)
SUBMIT = "submit_decision"


def scope(ctx: Context, name: str) -> dict[str, str]:
    if name == "get_strategy_stats":
        return {"strategyId": "trend_pullback_v1", "version": "1.0.0", "asOf": ctx.asOf}
    if name == "get_macro_context":
        return {"macroSnapshotId": ctx.macroSnapshotId}
    if name not in READS:
        raise ValueError("Unknown function")
    return {"snapshotId": ctx.snapshotId}


def read(ctx: Context, name: str, args: object) -> object:
    if args != scope(ctx, name):
        raise ValueError("Outside run")
    if name == "get_market_snapshot":
        return ctx.model_dump(
            mode="json",
            include={
                "snapshotId",
                "asOf",
                "source",
                "bid",
                "ask",
                "quoteAt",
                "evidence",
            },
        )
    if name == "get_strategy_candidates":
        return [c.model_dump(mode="json") for c in ctx.candidates]
    if name == "get_macro_context":
        return ctx.model_dump(
            mode="json", include={"macroSnapshotId", "events", "riskFlag"}
        )
    if name == "get_exposure_summary":
        return {"status": "UNAVAILABLE", "entriesEnabled": False}
    return {"status": "UNAVAILABLE", "sampleSize": 0}


def tools(ctx: Context) -> list[dict[str, Any]]:
    def function(name: str, properties: dict[str, Any]) -> dict[str, Any]:
        return {
            "type": "function",
            "name": name,
            "strict": True,
            "parameters": {
                "type": "object",
                "properties": properties,
                "required": list(properties),
                "additionalProperties": False,
            },
        }

    definitions = [
        function(
            name,
            {k: {"type": "string", "enum": [v]} for k, v in scope(ctx, name).items()},
        )
        for name in READS
    ]
    definitions.append(
        function(
            SUBMIT,
            {
                "action": {"type": "string", "enum": ["SELECT", "WAIT"]},
                "snapshotId": {"type": "string", "enum": [ctx.snapshotId]},
                "candidateId": {"type": ["string", "null"]},
                "evidenceIds": {"type": "array", "items": {"type": "string"}},
                "reasonCode": {"type": "string", "enum": list(SUMMARIES)},
                "summary": {"type": "string", "enum": list(SUMMARIES.values())},
            },
        )
    )
    return definitions
