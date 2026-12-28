"""Read-only technical observations. No provider, calendar or trading tools."""

from datetime import timedelta
from decimal import Decimal
from typing import Annotated, Callable, Literal, Self, cast
from pydantic import Field, model_validator

from .models import WIDTH, Analysis, Frozen, Hash, Price, TF, Utc, digest, moment
from .strategies import analyze
from .demo_context import Regime, Schedule, classify, schedule


class DemoBar(Frozen):
    timeframe: TF
    openAt: Utc
    closeAt: Utc
    availableAt: Utc
    open: Price
    high: Price
    low: Price
    close: Price
    tickVolume: int = Field(ge=0)

    @property
    def ref(self) -> str:
        return digest(self.model_dump())


Rows = Annotated[tuple[DemoBar, ...], Field(min_length=1, max_length=48)]


class Series(Frozen):
    M5: Rows
    M15: Rows
    H1: Rows
    H4: Rows


class DisplaySpec(Frozen):
    contextVersion: Literal[2]
    brokerSymbol: Literal["XAUUSD", "XAUUSD.demo", "XAUUSDm", "GOLD"]
    tickSize: Annotated[str, Field(pattern=r"^(1|0\.0{0,7}1)$")]
    basis: Literal["DISPLAY_PRECISION"]


class DemoSnapshot(Frozen):
    snapshotId: Hash
    mode: Literal["DEMO"]
    source: Literal["DEMO_BROKER"]
    asOf: Utc
    offset: int = Field(ge=-43200, le=50400, multiple_of=900)
    series: Series
    spec: DisplaySpec

    @model_validator(mode="after")
    def check(self) -> Self:
        if self.snapshotId != digest(self.model_dump(exclude={"snapshotId"})):
            raise ValueError("Snapshot mismatch")
        now = moment(self.asOf)
        for tf, width in WIDTH.items():
            rows: Rows = getattr(self.series, tf)
            for i, b in enumerate(rows):
                start = moment(b.openAt)
                if (
                    b.timeframe != tf
                    or (start.timestamp() + self.offset) % width
                    or moment(b.closeAt) - start != timedelta(seconds=width)
                    or b.availableAt != self.asOf
                    or b.closeAt > self.asOf
                    or (i and rows[i - 1].closeAt > b.openAt)
                    or not all(
                        0 < Decimal(b.low) <= Decimal(v) <= Decimal(b.high)
                        and Decimal(v) % Decimal(self.spec.tickSize) == 0
                        for v in (b.open, b.high, b.low, b.close)
                    )
                ):
                    raise ValueError("Invalid demo history")
            if now - moment(rows[-1].closeAt) >= timedelta(seconds=width):
                raise ValueError("Missing latest closed candle")
        return self


Bias = Literal["UP", "DOWN", "MIXED", "UNKNOWN"]


class MockReview(Frozen):
    provider: Literal["MOCK"] = "MOCK"
    modelId: Literal["mock-technical-v1"] = "mock-technical-v1"
    action: Literal["WAIT"] = "WAIT"
    reason: Literal["CALENDAR_UNAVAILABLE"] = "CALENDAR_UNAVAILABLE"
    h1: Bias
    h4: Bias


class Research(Frozen):
    analysis: Analysis
    gaps: int
    review: MockReview
    regime: Regime
    schedule: Schedule | None


def research(snapshot: DemoSnapshot) -> Research:
    # The pinned, pure strategy consumes the same bar attributes in both
    # schemas. Keep the PAPER validator and its source literals unchanged.
    calculate = cast(Callable[[DemoSnapshot], Analysis], analyze)
    report = calculate(snapshot)
    facts = {e.id: e.value for e in report.evidence}

    def bias(tf: TF, rows: Rows) -> Bias:
        if tf + "_EMA" not in facts:
            return "UNKNOWN"
        delta = Decimal(rows[-1].close) - Decimal(facts[tf + "_EMA"])
        slope = Decimal(facts[tf + "_SLOPE"])
        return (
            "UP"
            if delta > 0 and slope > 0
            else "DOWN"
            if delta < 0 and slope < 0
            else "MIXED"
        )

    s = snapshot.series
    gaps = sum(
        a.closeAt != b.openAt
        for rows in (s.M5, s.M15, s.H1, s.H4)
        for a, b in zip(rows, rows[1:])
    )
    start = 0
    for i in range(1, len(s.M5)):
        if s.M5[i - 1].closeAt != s.M5[i].openAt:
            start = i
    return Research(
        schedule=schedule(snapshot.asOf),
        regime=classify(tuple(Decimal(b.high) - Decimal(b.low) for b in s.M5[start:])),
        analysis=report,
        gaps=gaps,
        review=MockReview(h1=bias("H1", s.H1), h4=bias("H4", s.H4)),
    )
