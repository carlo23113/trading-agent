"""Local descriptive model and manually reviewed, schedule-only BLS vintages."""

from datetime import datetime, UTC
from decimal import Decimal
from typing import Literal
from zoneinfo import ZoneInfo

from .models import Frozen, Hash, Utc, digest, moment


class Regime(Frozen):
    modelId: Literal["m5-range-kmeans-v1"] = "m5-range-kmeans-v1"
    state: Literal["LOWER", "HIGHER", "UNAVAILABLE"]
    samples: int
    centers: tuple[str, str] | None


def classify(ranges: tuple[Decimal, ...]) -> Regime:
    # Hold out the last closed candle. Fit two clusters on prior ranges.
    history = ranges[:-1]
    unavailable = Regime(state="UNAVAILABLE", samples=len(history), centers=None)
    if len(history) < 24 or min(history) == max(history):
        return unavailable
    low, high = min(history), max(history)
    for _ in range(48):
        mid = (low + high) / 2
        left = [v for v in history if v <= mid]
        right = [v for v in history if v > mid]
        if min(len(left), len(right)) < 3:
            return unavailable
        pair = sum(left, Decimal(0)) / len(left), sum(right, Decimal(0)) / len(right)
        if pair == (low, high):
            return Regime(
                state="LOWER" if ranges[-1] <= mid else "HIGHER",
                samples=len(history),
                centers=(format(low, ".8f"), format(high, ".8f")),
            )
        low, high = pair
    return unavailable


class Event(Frozen):
    event: Literal["JOLTS", "EMPLOYMENT", "CPI", "PPI"]
    period: str
    scheduledAt: Utc
    start: Utc
    end: Utc


class Schedule(Frozen):
    provider: Literal["BLS"] = "BLS"
    sourceUrl: Literal["https://www.bls.gov/schedule/2027/01_sched_list.htm"] = (
        "https://www.bls.gov/schedule/2027/01_sched_list.htm"
    )
    observedAt: Utc
    revision: int
    payloadHash: Hash
    events: tuple[Event, ...]
    coverage: Literal["PARTIAL"] = "PARTIAL"


def release(
    name: Literal["JOLTS", "EMPLOYMENT", "CPI", "PPI"], period: str, local: str
) -> Event:
    from datetime import timedelta

    t = (
        datetime.strptime(local, "%Y-%m-%d %H:%M")
        .replace(tzinfo=ZoneInfo("America/New_York"))
        .astimezone(UTC)
    )
    fmt = "%Y-%m-%dT%H:%M:%SZ"
    window = timedelta(minutes=30)
    return Event(
        event=name,
        period=period,
        scheduledAt=t.strftime(fmt),
        start=(t - window).strftime(fmt),
        end=(t + window).strftime(fmt),
    )


def schedule(as_of: str) -> Schedule | None:
    observed = "2026-12-28T12:24:16Z"
    if moment(as_of) < moment(observed):
        return None
    events = (
        release("JOLTS", "2026-11", "2027-01-05 10:00"),
        release("EMPLOYMENT", "2026-12", "2027-01-08 08:30"),
        release("CPI", "2026-12", "2027-01-13 08:30"),
        release("PPI", "2026-12", "2027-01-14 08:30"),
    )
    return Schedule(
        observedAt=observed,
        revision=1,
        events=events,
        payloadHash=digest([e.model_dump() for e in events]),
    )
