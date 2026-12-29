"""Strict wire contract for a single dedicated demo account."""

import hashlib
import hmac
import json
from decimal import Decimal
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

Hash = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Price = Annotated[str, Field(pattern=r"^(0|[1-9][0-9]{0,13})(\.[0-9]{1,10})?$")]
Count = Annotated[int, Field(ge=0, le=9007199254740991)]


class Strict(BaseModel):
    model_config = ConfigDict(
        frozen=True, strict=True, extra="forbid", hide_input_in_errors=True
    )


class Policy(Strict):
    policyHash: Hash
    specVersion: Hash
    magic: int = Field(gt=0, le=2147483647)
    maxLots: Price
    maxNotional: Price
    minFreeMargin: Price
    minMarginLevel: Price
    maxSpreadTicks: int = Field(gt=0)
    slipTicks: int = Field(gt=0)
    maxAgeMs: int = Field(gt=0, le=3000)
    maxLeverage: int = Field(gt=0)
    maxLoss: Price
    minRoundTripCosts: Price

    @model_validator(mode="after")
    def limits(self) -> Self:
        for amount in (
            self.maxLots,
            self.maxNotional,
            self.minFreeMargin,
            self.minMarginLevel,
            self.maxLoss,
            self.minRoundTripCosts,
        ):
            if Decimal(amount) <= 0:
                raise ValueError("Missing demo limit")
        return self


class Intent(Strict):
    mode: Literal["DEMO"]
    accountId: Literal["demo-1"]
    identityHash: Hash
    symbol: Literal["XAUUSD", "XAUUSD.demo", "XAUUSDm"]
    operation: Literal["OPEN"]
    intentId: Hash
    snapshotId: Hash
    candidateId: Hash
    riskCheckId: Hash
    policyHash: Hash
    specVersion: Hash
    magic: Count
    stopEpoch: Count
    session: Hash
    issuedAt: Count
    expiresAt: Count
    side: Literal["BUY", "SELL"]
    quantity: Price
    entryMin: Price
    entryMax: Price
    stopLoss: Price
    takeProfit: Price
    totalCosts: Price
    reservedLoss: Price
    marginLimit: Price

    @model_validator(mode="after")
    def check(self) -> Self:
        sl, lo, hi, tp = map(
            Decimal, (self.stopLoss, self.entryMin, self.entryMax, self.takeProfit)
        )
        valid = sl < lo <= hi < tp if self.side == "BUY" else tp < lo <= hi < sl
        if (
            not valid
            or min(
                sl,
                tp,
                Decimal(self.quantity),
                Decimal(self.reservedLoss),
                Decimal(self.totalCosts),
                Decimal(self.marginLimit),
            )
            <= 0
            or not 0 < self.expiresAt - self.issuedAt <= 30000
        ):
            raise ValueError("Invalid approval")
        return self


class Command(Strict):
    action: Literal["preflight", "execute", "reconcile"]
    nonce: Hash
    issuedAt: Count
    intent: Intent


def unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("Duplicate field")
    return data


def authenticate(body: bytes, signature: str, key: bytes, now: int) -> Command:
    if (
        len(key) != 32
        or len(body) > 8192
        or not hmac.compare_digest(
            hmac.digest(key, body, "sha256").hex().encode(), signature.encode()
        )
    ):
        raise PermissionError("Invalid service signature")
    cmd = Command.model_validate(json.loads(body, object_pairs_hook=unique))
    if not 0 <= now - cmd.issuedAt <= 5000:
        raise PermissionError("Expired nonce")
    return cmd


def fingerprint(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
