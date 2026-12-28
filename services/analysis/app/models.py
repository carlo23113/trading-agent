import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from hashlib import sha256
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

TF = Literal["M5", "M15", "H1", "H4"]
WIDTH: dict[TF, int] = {"M5": 300, "M15": 900, "H1": 3600, "H4": 14400}
Utc = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")]
Price = Annotated[str, Field(pattern=r"^(0|[1-9]\d{0,13})(\.\d{1,10})?$")]
Hash = Annotated[str, Field(pattern="^[a-f0-9]{64}$")]


def moment(stamp: str) -> datetime:
    return datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)


def digest(data: object) -> str:
    return sha256(
        json.dumps(data, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


class Frozen(BaseModel):
    model_config = ConfigDict(
        frozen=True, extra="forbid", strict=True, allow_inf_nan=False
    )


class Bar(Frozen):
    timeframe: TF
    openAt: Utc
    closeAt: Utc
    availableAt: Utc
    open: Price
    high: Price
    low: Price
    close: Price
    tickVolume: int = Field(ge=0)
    spreadPoints: int = Field(ge=0)
    revision: int = Field(ge=0)
    closed: Literal[True]
    source: Literal["SIMULATED"]
    brokerSymbol: Literal["XAUUSD"]

    @model_validator(mode="after")
    def validate_bar(self) -> Self:
        width = WIDTH[self.timeframe]
        start = moment(self.openAt)
        if (
            start.timestamp() % width
            or moment(self.closeAt) - start != timedelta(seconds=width)
            or moment(self.availableAt) < moment(self.closeAt)
        ):
            raise ValueError("Invalid UTC interval")
        if not all(
            0 < Decimal(self.low) <= Decimal(p) <= Decimal(self.high)
            for p in (self.open, self.close)
        ):
            raise ValueError("Invalid OHLC")
        return self

    @property
    def ref(self) -> str:
        return digest(self.model_dump())


Rows = Annotated[tuple[Bar, ...], Field(min_length=1, max_length=48)]


class Series(Frozen):
    M5: Rows
    M15: Rows
    H1: Rows
    H4: Rows


class Spec(Frozen):
    symbol: Literal["XAUUSD"]
    brokerSymbol: Literal["XAUUSD"]
    tickSize: Price
    version: str = Field(min_length=1, max_length=128)
    capturedAt: Utc


class MarketSnapshot(Frozen):
    snapshotId: Hash
    asOf: Utc
    mode: Literal["PAPER"]
    source: Literal["SIMULATED"]
    series: Series
    spec: Spec

    @model_validator(mode="after")
    def point_in_time(self) -> Self:
        now = moment(self.asOf)
        if moment(self.spec.capturedAt) > now or Decimal(self.spec.tickSize) <= 0:
            raise ValueError("Invalid instrument")
        for tf, width in WIDTH.items():
            rows: Rows = getattr(self.series, tf)
            for i, b in enumerate(rows):
                if (
                    b.timeframe != tf
                    or b.availableAt > self.asOf
                    or (
                        i
                        and (
                            rows[i - 1].closeAt != b.openAt
                            or rows[i - 1].availableAt > b.availableAt
                        )
                    )
                ):
                    raise ValueError("Gap or unavailable candle")
            if not 0 <= (now - moment(rows[-1].closeAt)).total_seconds() < width:
                raise ValueError("Stale close")
        return self


class Parameters(Frozen):
    enabled: bool = True
    emaBars: int = Field(default=20, ge=2, le=200)
    atrBars: int = Field(default=14, ge=2, le=100)
    left: int = Field(default=2, ge=1, le=10)
    right: int = Field(default=2, ge=1, le=10)
    zoneTicks: int = Field(default=5, ge=0, le=100)
    breakTicks: int = Field(default=1, ge=0, le=100)
    stopAtrPct: int = Field(default=25, ge=1, le=200)
    entryTicks: int = Field(default=2, ge=1, le=50)
    rewardR: int = Field(default=2, ge=1, le=10)
    ttlSeconds: int = Field(default=60, ge=1, le=120)
    session: Literal["London", "New York", "Either"] = "Either"


class Evidence(Frozen):
    id: str
    timeframe: TF
    value: str
    availableAt: Utc
    barId: Hash
    version: Literal["1.0.0"] = "1.0.0"


class Candidate(Frozen):
    candidateId: Hash
    snapshotId: Hash
    strategyId: Literal["trend_pullback_v1"] = "trend_pullback_v1"
    strategyVersion: Literal["1.0.0"] = "1.0.0"
    symbol: Literal["XAUUSD"] = "XAUUSD"
    side: Literal["BUY", "SELL"]
    entryType: Literal["MARKET"] = "MARKET"
    entryMin: Price
    entryMax: Price
    stopLoss: Price
    takeProfit: Price
    expiresAt: Utc
    evidenceIds: tuple[str, ...]
    invalidationCode: Literal["SWING_BREAK"] = "SWING_BREAK"
    regime: Literal["TREND"] = "TREND"


Reason = Literal[
    "DISABLED",
    "WARMUP",
    "SESSION_CLOSED",
    "BIAS_CONFLICT",
    "NO_PULLBACK",
    "NO_TRIGGER",
    "NO_SWING",
    "SWING_BREAK",
    "EXPIRED",
    "INVALID_GEOMETRY",
    "SETUP",
]


class Analysis(Frozen):
    snapshotId: Hash
    asOf: Utc
    strategyId: Literal["trend_pullback_v1"] = "trend_pullback_v1"
    strategyVersion: Literal["1.0.0"] = "1.0.0"
    featureVersion: Literal["1.0.0"] = "1.0.0"
    parameters: Parameters
    evidence: tuple[Evidence, ...]
    reason: Reason
    candidates: tuple[Candidate, ...] = ()
    entryEligible: Literal[False] = False
