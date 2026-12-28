from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal
from hashlib import sha256
from threading import RLock
from typing import Any, Literal, Protocol
from pydantic import BaseModel, ConfigDict, Field


class Identity(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid", hide_input_in_errors=True)
    login: int = Field(gt=0)
    server: str = Field(min_length=1, max_length=100)
    symbol: Literal["XAUUSD", "XAUUSD.demo"]
    mode: Literal["DEMO"]


class Terminal(Protocol):
    ACCOUNT_TRADE_MODE_DEMO: int

    def terminal_info(self) -> Any: ...
    def account_info(self) -> Any: ...
    def symbol_info(self, symbol: str) -> Any: ...
    def symbol_info_tick(self, symbol: str) -> Any: ...
    def copy_rates_from_pos(self, symbol: str, tf: int, start: int, n: int) -> Any: ...
    def positions_get(self) -> Any: ...
    def orders_get(self) -> Any: ...


def stamp(ms: int) -> str:
    return datetime.fromtimestamp(ms // 1000, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def milliseconds(ms: int) -> str:
    return f"{stamp(ms)[:-1]}.{ms % 1000:03}Z"


def number(raw: object, positive: bool = True) -> str:
    value = Decimal(str(raw))
    if (
        not value.is_finite()
        or (positive and value <= 0)
        or value.adjusted() > 13
        or value.as_tuple().exponent not in range(-10, 15)
    ):
        raise ValueError("Invalid decimal")
    return format(value, "f")


def fingerprint(items: Any) -> str:
    if items is None:
        raise ValueError("State unavailable")
    return sha256(repr(sorted(map(str, items))).encode()).hexdigest()


widths = {"M5": 300, "M15": 900, "H1": 3600, "H4": 14400}


class DemoReads:
    def __init__(
        self, terminal: Terminal, expected: Identity, clock: Callable[[], int]
    ):
        self.mt = terminal
        self.expected = expected
        self.clock = clock
        self.lock = RLock()

    def verify(self) -> Any:
        account = self.mt.account_info()
        if (
            not self.mt.terminal_info().connected
            or account is None
            or account.trade_mode != self.mt.ACCOUNT_TRADE_MODE_DEMO
            or account.login != self.expected.login
            or account.server != self.expected.server
        ):
            raise PermissionError("Unverified demo identity")
        return account

    def read(
        self, kind: str, tf: str = "M5", count: int = 48
    ) -> dict[str, Any] | list[dict[str, Any]]:
        with self.lock:
            account = self.verify()
            symbol = self.expected.symbol
            info = self.mt.symbol_info(symbol)
            if (
                info is None
                or info.name != symbol
                or not info.visible
                or info.currency_base != "XAU"
                or info.currency_profit != "USD"
            ):
                raise ValueError("Symbol mismatch")
            result = self._read(kind, tf, count, account, info)
            self.verify()
            return result

    def _read(
        self, kind: str, tf: str, count: int, account: Any, info: Any
    ) -> dict[str, Any] | list[dict[str, Any]]:
        symbol = self.expected.symbol
        if kind == "instruments":
            if (
                not 0 <= info.digits <= 10
                or info.volume_min > info.volume_max
                or min(info.trade_stops_level, info.trade_freeze_level) < 0
            ):
                raise ValueError("Invalid limits")
            spec = dict(
                symbol="XAUUSD",
                brokerSymbol=symbol,
                digits=info.digits,
                point=number(info.point),
                tickSize=number(info.trade_tick_size),
                tickValue=number(info.trade_tick_value),
                contractSize=number(info.trade_contract_size),
                volumeMin=number(info.volume_min),
                volumeMax=number(info.volume_max),
                volumeStep=number(info.volume_step),
                stopsLevel=info.trade_stops_level,
                freezeLevel=info.trade_freeze_level,
                allowedFilling=[
                    name
                    for mask, name in [(1, "FOK"), (2, "IOC"), (4, "BOC")]
                    if info.filling_mode & mask
                ],
                allowedOperations=[],
                marginCurrency=info.currency_margin,
                profitCurrency=info.currency_profit,
            )
            return dict(
                **spec,
                version=sha256(repr(spec).encode()).hexdigest(),
                capturedAt=stamp(self.clock()),
            )
        if kind == "bars":
            if tf not in widths or not 1 <= count <= 64:
                raise ValueError("Invalid range")
            width = widths[tf]
            rows = self.mt.copy_rates_from_pos(
                symbol, getattr(self.mt, "TIMEFRAME_" + tf), 1, count
            )
            now = self.clock()
            if rows is None or len(rows) != count:
                raise ValueError("Incomplete history")
            bars = []
            for index, row in enumerate(rows):
                start = int(row["time"])
                if start != (now // 1000 // width - count + index) * width:
                    raise ValueError("Stale, missing or forming bar")
                prices = {
                    key: number(row[key]) for key in ("open", "high", "low", "close")
                }
                if min(int(row["spread"]), int(row["tick_volume"])) < 0 or not all(
                    Decimal(prices["low"])
                    <= Decimal(prices[k])
                    <= Decimal(prices["high"])
                    for k in ("open", "close")
                ):
                    raise ValueError("Invalid candle")
                bars.append(
                    dict(
                        **prices,
                        source="DEMO_BROKER",
                        brokerSymbol=symbol,
                        timeframe=tf,
                        openAt=stamp(start * 1000),
                        closeAt=stamp((start + width) * 1000),
                        availableAt=stamp(now),
                        tickVolume=int(row["tick_volume"]),
                        spreadPoints=int(row["spread"]),
                        closed=True,
                        revision=0,
                    )
                )
            return bars
        tick = self.mt.symbol_info_tick(symbol)
        now = self.clock()
        if (
            tick is None
            or not 0 <= now - tick.time_msc <= 3000
            or Decimal(number(tick.bid)) > Decimal(number(tick.ask))
        ):
            raise ValueError("Invalid tick")
        if kind == "quotes":
            return dict(
                source="DEMO_BROKER",
                bid=number(tick.bid),
                ask=number(tick.ask),
                sequence=tick.time_msc,
                brokerAt=milliseconds(tick.time_msc),
                receivedAt=milliseconds(now),
            )
        if kind != "account" or account.margin < 0:
            raise ValueError("Unavailable")
        return dict(
            accountId="demo-1",
            mode="DEMO",
            source="DEMO_BROKER",
            brokerServer=account.server,
            currency=account.currency,
            brokerAt=stamp(tick.time_msc),
            balance=number(account.balance, False),
            equity=number(account.equity, False),
            marginUsed=number(account.margin, False),
            availableMargin=number(account.margin_free, False),
            positionsFingerprint=fingerprint(self.mt.positions_get()),
            ordersFingerprint=fingerprint(self.mt.orders_get()),
        )
