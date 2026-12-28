from datetime import timedelta
from decimal import ROUND_CEILING, ROUND_FLOOR, Context, localcontext
from decimal import Decimal as D
from types import MappingProxyType

from .features import atr, ema, evidence, pivot, session
from .models import (
    Analysis,
    Bar,
    Candidate,
    Evidence,
    MarketSnapshot,
    Parameters,
    Reason,
    digest,
    moment,
)

REGISTRY = MappingProxyType(
    {
        "trend_pullback_v1": True,
        "liquidity_sweep_v1": False,
        "breakout_retest_v1": False,
        "fvg_retrace_v1": False,
        "range_reversion_v1": False,
    }
)


def analyze(snapshot: MarketSnapshot, params: Parameters = Parameters()) -> Analysis:
    with localcontext(Context(prec=40)):
        return _trend(snapshot, params)


def _trend(s: MarketSnapshot, p: Parameters) -> Analysis:
    features: list[Evidence] = []

    def record(key: str, value: str, bar: Bar, confirmed: Bar | None = None) -> None:
        features.append(evidence(key, value, bar, confirmed))

    def result(reason: Reason, candidate: Candidate | None = None) -> Analysis:
        return Analysis(
            snapshotId=s.snapshotId,
            asOf=s.asOf,
            parameters=p,
            evidence=tuple(features),
            reason=reason,
            candidates=(candidate,) if candidate else (),
        )

    if not p.enabled or not REGISTRY["trend_pullback_v1"]:
        return result("DISABLED")
    rows = s.series
    trigger = rows.M5[-1]
    pull = rows.M15[-1]
    if min(len(rows.H1), len(rows.H4), len(rows.M15) - 1) <= p.emaBars or len(
        rows.M5
    ) < max(p.atrBars + 1, p.left + p.right + 1):
        return result("WARMUP")
    now = moment(s.asOf)
    expires = moment(trigger.closeAt) + timedelta(seconds=p.ttlSeconds)
    tick = D(s.spec.tickSize)

    def trend(series: tuple[Bar, ...]) -> int:
        level, slope = ema(series, p.emaBars)
        last = series[-1]
        record(last.timeframe + "_EMA", format(level, ".10f"), last)
        record(last.timeframe + "_SLOPE", format(slope, ".10f"), last)
        return (
            1
            if D(last.close) > level and slope > 0
            else -1
            if D(last.close) < level and slope < 0
            else 0
        )

    h1 = trend(rows.H1)
    h4 = trend(rows.H4)
    zone, _ = ema(rows.M15[:-1], p.emaBars)
    record("M15_PRIOR_EMA", format(zone, ".10f"), rows.M15[-2])
    touched = (
        D(pull.low) - tick * p.zoneTicks <= zone <= D(pull.high) + tick * p.zoneTicks
    )
    record("M15_PULLBACK", "TOUCH" if touched else "MISS", pull)
    direction = D(trigger.close) - D(trigger.open)
    record("M5_BODY", format(direction, "f"), trigger)
    volatility = atr(rows.M5, p.atrBars)
    record("M5_ATR", format(volatility, ".10f"), trigger)
    if now >= expires:
        return result("EXPIRED")
    if not session(now, p.session):
        return result("SESSION_CLOSED")
    if h1 == 0 or h1 != h4:
        return result("BIAS_CONFLICT")
    if not touched:
        return result("NO_PULLBACK")
    if (
        pull.closeAt >= trigger.closeAt
        or pull.availableAt > trigger.availableAt
        or direction * h1 <= 0
    ):
        return result("NO_TRIGGER")
    buy = h1 == 1
    swing = pivot(rows.M5, p.left, p.right, buy)
    if swing is None:
        return result("NO_SWING")
    bar, confirmed = swing
    level = D(bar.low if buy else bar.high)
    record(
        "M5_SWING_LOW" if buy else "M5_SWING_HIGH",
        format(level, "f"),
        bar,
        rows.M5[confirmed],
    )
    if any(
        (D(b.close) - level) * h1 < -tick * p.breakTicks
        for b in rows.M5[confirmed + 1 :]
    ):
        return result("SWING_BREAK")
    center = D(trigger.close)
    if center % tick or volatility <= 0:
        return result("INVALID_GEOMETRY")
    minimum = center - tick * p.entryTicks
    maximum = center + tick * p.entryTicks
    raw = level - h1 * max(tick, volatility * p.stopAtrPct / 100)
    stop = (raw / tick).to_integral_value(
        rounding=ROUND_FLOOR if buy else ROUND_CEILING
    ) * tick
    worst = maximum if buy else minimum
    target = worst + (worst - stop) * p.rewardR
    if (
        (minimum - stop if buy else stop - maximum) <= 0
        or min(minimum, stop, target) <= 0
        or max(maximum, target, stop) >= D("1e14")
    ):
        return result("INVALID_GEOMETRY")
    key = digest(
        [
            s.snapshotId,
            "trend_pullback_v1",
            "1.0.0",
            p.model_dump(),
            [e.model_dump() for e in features],
            s.spec.model_dump(),
            [
                "BUY" if buy else "SELL",
                format(minimum, "f"),
                format(maximum, "f"),
                format(stop, "f"),
                format(target, "f"),
                expires.strftime("%Y-%m-%dT%H:%M:%SZ"),
            ],
        ]
    )
    return result(
        "SETUP",
        Candidate(
            candidateId=key,
            snapshotId=s.snapshotId,
            side="BUY" if buy else "SELL",
            entryMin=format(minimum, "f"),
            entryMax=format(maximum, "f"),
            stopLoss=format(stop, "f"),
            takeProfit=format(target, "f"),
            expiresAt=expires.strftime("%Y-%m-%dT%H:%M:%SZ"),
            evidenceIds=tuple(e.id for e in features),
        ),
    )


def propose(
    strategy_id: str, snapshot: MarketSnapshot, params: Parameters = Parameters()
) -> tuple[Candidate, ...]:
    if not REGISTRY.get(strategy_id, False):
        return ()
    return analyze(snapshot, params).candidates
