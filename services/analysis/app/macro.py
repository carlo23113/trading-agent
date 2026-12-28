"""Offline synthetic observations. No real release schedule or consensus feed."""

from datetime import UTC, datetime
from typing import Literal, Protocol
from zoneinfo import ZoneInfo

from pydantic import Field

from .models import Frozen, Utc, digest, moment


def utc(local: str, zone: str) -> str:
    wall = datetime.strptime(local, "%Y-%m-%d %H:%M:%S")
    tz = ZoneInfo(zone)
    choices = {wall.replace(tzinfo=tz, fold=fold).astimezone(UTC) for fold in (0, 1)}
    result = [x for x in choices if x.astimezone(tz).replace(tzinfo=None) == wall]
    if len(result) != 1:
        raise ValueError("Ambiguous or nonexistent local time")
    return result[0].strftime("%Y-%m-%dT%H:%M:%SZ")


class Version(Frozen):
    provider: str = "fixture-a"
    providerEventId: str
    eventType: str
    period: str
    currency: str = "USD"
    impact: str = "HIGH"
    timezone: str = "America/New_York"
    sourceUrl: str = "https://calendar.invalid/simulated"
    scheduledAt: Utc
    forecast: str | None = None
    previous: str | None = None
    actual: str | None = None
    units: str
    actualUnits: str | None = None
    actualPeriod: str | None = None
    releasedAt: Utc | None = None
    firstObservedAt: Utc
    ingestedAt: Utc
    revision: int = Field(default=0, ge=0)
    status: Literal[
        "SCHEDULED", "RELEASED", "REVISED", "DELAYED", "CANCELLED", "UNKNOWN"
    ] = "SCHEDULED"


class Context(Frozen):
    provider: str
    checkedAt: Utc
    coverageFrom: Utc
    coverageTo: Utc
    healthy: bool
    spreadStable: bool | None
    volatilityStable: bool | None


class CalendarProvider(Protocol):
    def calendar(self) -> tuple[Version, ...]: ...


class ReleaseProvider(Protocol):
    def releases(self) -> tuple[Version, ...]: ...


class MarketContextProvider(Protocol):
    def context(self) -> Context: ...


class Fixture:
    def calendar(self) -> tuple[Version, ...]:
        def event(
            key: str,
            kind: str,
            time: str,
            units: str,
            forecast: str | None,
            previous: str | None,
        ) -> Version:
            return Version(
                providerEventId=key,
                eventType=kind,
                period="SIM-2026-11",
                units=units,
                forecast=forecast,
                previous=previous,
                scheduledAt=utc("2026-12-01 " + time, "America/New_York"),
                firstObservedAt="2026-11-30T10:00:00Z",
                ingestedAt="2026-11-30T10:00:01Z",
            )

        return (
            event("sim-1", "CPI", "08:30:00", "pct", "0.2", "0.1"),
            event("sim-2", "PPI", "09:15:00", "pct", "0.3", "0.2"),
            event("sim-3", "FOMC_DECISION", "14:00:00", "pct", None, None),
            event("sim-4", "FOMC_PRESS", "14:30:00", "statement", None, None),
        )

    def releases(self) -> tuple[Version, ...]:
        original = self.calendar()[0]

        def update(revision: int, status: str, value: str, stamp: str) -> Version:
            return Version.model_validate(
                {
                    **original.model_dump(),
                    "actual": value,
                    "actualPeriod": original.period,
                    "actualUnits": original.units,
                    "releasedAt": "2026-12-01T13:30:00Z",
                    "firstObservedAt": stamp,
                    "ingestedAt": stamp,
                    "revision": revision,
                    "status": status,
                }
            )

        return (
            update(1, "RELEASED", "0.4", "2026-12-01T13:30:03Z"),
            update(2, "REVISED", "0.3", "2026-12-01T13:58:00Z"),
            update(3, "REVISED", "0.5", "2026-12-01T15:00:00Z"),
        )

    def context(self) -> Context:
        return Context(
            provider="fixture-a",
            checkedAt="2026-12-01T14:05:00Z",
            coverageFrom="2026-12-01T00:00:00Z",
            coverageTo="2026-12-02T00:00:00Z",
            healthy=True,
            spreadStable=True,
            volatilityStable=True,
        )


def collect(
    calendar: CalendarProvider,
    releases: ReleaseProvider,
    context: MarketContextProvider,
    as_of: str,
) -> dict[str, object]:
    cutoff = moment(as_of)
    versions = []
    for item in (*calendar.calendar(), *releases.releases()):
        if any(
            moment(t) > cutoff
            for t in (item.firstObservedAt, item.ingestedAt, item.releasedAt)
            if t
        ):
            continue
        payload = item.model_dump()
        versions.append({**payload, "payloadHash": digest(payload)})
    state = context.context()
    return {
        "source": "SIMULATED",
        "asOf": as_of,
        "health": [state.model_dump()] if moment(state.checkedAt) <= cutoff else [],
        "versions": versions,
    }


if __name__ == "__main__":
    import json
    import sys

    fixture = Fixture()
    print(json.dumps(collect(fixture, fixture, fixture, sys.argv[1])))
