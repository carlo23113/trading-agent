from datetime import datetime
from decimal import Decimal as D
from types import MappingProxyType
from zoneinfo import ZoneInfo

from .models import TF, Bar, Evidence, Rows

# Each ID names one deterministic measurement at the snapshot cutoff.
FEATURES: MappingProxyType[str, TF] = MappingProxyType(
    {
        "H1_EMA": "H1",
        "H1_SLOPE": "H1",
        "H4_EMA": "H4",
        "H4_SLOPE": "H4",
        "M15_PRIOR_EMA": "M15",
        "M15_PULLBACK": "M15",
        "M5_BODY": "M5",
        "M5_ATR": "M5",
        "M5_SWING_LOW": "M5",
        "M5_SWING_HIGH": "M5",
    }
)


def evidence(key: str, value: str, bar: Bar, confirmed: Bar | None = None) -> Evidence:
    if FEATURES[key] != bar.timeframe:
        raise ValueError("Wrong feature timeframe")
    return Evidence(
        id=key,
        timeframe=bar.timeframe,
        value=value,
        barId=bar.ref,
        availableAt=(confirmed or bar).availableAt,
    )


def ema(rows: Rows, n: int) -> tuple[D, D]:
    if len(rows) <= n:
        raise ValueError("EMA slope warmup")
    values = [D(b.close) for b in rows]
    current = sum(values[:n], D(0)) / n
    slope = D(0)
    for price in values[n:]:
        slope = (price - current) * 2 / (n + 1)
        current += slope
    return current, slope


def atr(rows: Rows, n: int) -> D:
    if len(rows) <= n:
        raise ValueError("ATR warmup")
    ranges = [
        max(D(b.high), D(a.close)) - min(D(b.low), D(a.close))
        for a, b in zip(rows, rows[1:])
    ]
    current = sum(ranges[:n], D(0)) / n
    for value in ranges[n:]:
        current = (current * (n - 1) + value) / n
    return current


def pivot(rows: Rows, left: int, right: int, low: bool) -> tuple[Bar, int] | None:
    # A strict extremum rejects equal-price ties on either side.
    def level(b: Bar) -> D:
        return D(b.low) if low else -D(b.high)

    for i in range(len(rows) - right - 1, left - 1, -1):
        if all(
            level(rows[i]) < level(rows[j])
            for j in range(i - left, i + right + 1)
            if i != j
        ):
            return rows[i], i + right
    return None


def session(now: datetime, choice: str) -> bool:
    for name, region in (("London", "Europe/London"), ("New York", "America/New_York")):
        local = now.astimezone(ZoneInfo(region))
        if choice in ("Either", name) and local.weekday() < 5 and 8 <= local.hour < 17:
            return True
    return False
