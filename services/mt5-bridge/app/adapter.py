from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal
from enum import StrEnum
from pathlib import PureWindowsPath
import re
from hashlib import sha256
from threading import RLock
from typing import Any, Literal, Protocol
from pydantic import BaseModel, ConfigDict, Field


class Reason(StrEnum):
    HOST = "HOST_CONFIGURATION"
    INIT = "MT5_INITIALIZATION"
    CONNECTION = "TERMINAL_DISCONNECTED"
    IDENTITY = "DEMO_IDENTITY_UNVERIFIED"
    SYMBOL = "SYMBOL_UNAVAILABLE"
    MISSING = "QUOTE_MISSING"
    STALE = "QUOTE_STALE"
    FUTURE = "QUOTE_AHEAD_OF_CLOCK"
    EXPIRED = "QUOTE_EXPIRED_DURING_READ"
    INVALID = "QUOTE_INVALID"
    READ = "EVIDENCE_UNAVAILABLE"
    PERMISSIONS = "PERMISSIONS_UNSTABLE"
    CONTRACT = "CONTRACT_UNSUPPORTED"
    MARGIN = "MARGIN_CURRENCY_UNSUPPORTED"
    ACCOUNT = "ACCOUNT_NOT_READY"
    GRID = "INVALID_VOLUME_OR_PRICE_GRID"
    MOVED = "QUOTE_CHANGED"
    STATE = "ACCOUNT_OR_SPEC_CHANGED"
    TRANSPORT = "LOCAL_TRANSPORT"


class DiagnosticError(ValueError):
    def __init__(self, reason: Reason):
        self.reason = reason
        super().__init__(reason.value)


class Identity(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid", hide_input_in_errors=True)
    login: int = Field(gt=0)
    server: str = Field(min_length=1, max_length=100)
    symbol: Literal["XAUUSD", "XAUUSD.demo", "XAUUSDm"]
    mode: Literal["DEMO"]


class Terminal(Protocol):
    ORDER_TYPE_BUY: int
    ORDER_TYPE_SELL: int

    def order_calc_profit(
        self, side: int, symbol: str, volume: float, entry: float, close: float
    ) -> float | None: ...
    def order_calc_margin(
        self, side: int, symbol: str, volume: float, entry: float
    ) -> float | None: ...

    ACCOUNT_TRADE_MODE_DEMO: int
    SYMBOL_TRADE_MODE_FULL: int
    SYMBOL_TRADE_EXECUTION_MARKET: int
    ACCOUNT_MARGIN_MODE_RETAIL_HEDGING: int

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
        return self._verified_state()[0]

    def _verified_state(self) -> tuple[Any, Any]:
        account = self.mt.account_info()
        terminal = self.mt.terminal_info()
        if terminal is None or terminal.connected is not True:
            raise DiagnosticError(Reason.CONNECTION)
        if (
            account is None
            or type(account.trade_mode) is not int
            or account.trade_mode != 0
            or account.trade_mode != self.mt.ACCOUNT_TRADE_MODE_DEMO
            or account.login != self.expected.login
            or account.server != self.expected.server
        ):
            raise PermissionError("Unverified demo identity")
        return account, terminal

    def read(
        self, kind: str, tf: str = "M5", count: int = 48
    ) -> dict[str, Any] | list[dict[str, Any]]:
        with self.lock:
            account, initial = self._verified_state()
            symbol = self.expected.symbol
            info = self.mt.symbol_info(symbol)
            if (
                info is None
                or info.name != symbol
                or not info.visible
                or info.currency_base != "XAU"
                or info.currency_profit != "USD"
            ):
                raise DiagnosticError(Reason.SYMBOL)
            result = self._read(kind, tf, count, account, info)
            _, final = self._verified_state()
            if kind in ("demo-check", "monitor") and isinstance(result, dict):
                if kind == "monitor":
                    folder = PureWindowsPath(initial.data_path).name
                    if initial.data_path != final.data_path or not re.fullmatch(
                        "[a-fA-F0-9]{32}", folder
                    ):
                        raise DiagnosticError(Reason.IDENTITY)
                    result["_folder"] = folder.upper()
                before = getattr(initial, "tradeapi_disabled", None)
                after = getattr(final, "tradeapi_disabled", None)
                if type(before) is not bool or type(after) is not bool:
                    restriction = "UNKNOWN"
                elif before != after:
                    restriction = "CHANGED"
                else:
                    restriction = "SET" if before else "NOT_SET"
                result["pythonRestriction"] = restriction
                result["checks"].update(
                    automatedTradingOff=all(
                        getattr(t, "trade_allowed", None) is False
                        for t in (initial, final)
                    ),
                    externalPythonTradingOff=restriction == "SET",
                )
                if not 0 <= self.clock() - result.pop("_tick_ms") <= 3000:
                    raise DiagnosticError(Reason.EXPIRED)
            return result

    def _read(
        self, kind: str, tf: str, count: int, account: Any, info: Any
    ) -> dict[str, Any] | list[dict[str, Any]]:
        symbol = self.expected.symbol
        if kind in ("demo-check", "monitor"):
            spec = self._read("instruments", tf, count, account, info)
            if not isinstance(spec, dict):
                raise ValueError("Invalid contract")
            quote = self._read("quotes", tf, count, account, info)
            if not isinstance(quote, dict):
                raise ValueError("Invalid quote")
            market_with_sl_tp = 1 | 16 | 32
            positions = self.mt.positions_get()
            orders = self.mt.orders_get()
            checks = dict(
                usdHedging=account.currency == "USD"
                and account.margin_mode == self.mt.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING,
                flat=positions == ()
                and orders == ()
                and Decimal(number(account.margin, False)) == 0
                and Decimal(number(account.balance)) == Decimal(number(account.equity)),
                marketExecution=info.trade_exemode
                == self.mt.SYMBOL_TRADE_EXECUTION_MARKET,
                fillOrKill="FOK" in spec["allowedFilling"],
                attachedProtection=info.order_mode & market_with_sl_tp
                == market_with_sl_tp,
                fullSymbolMode=info.trade_mode == self.mt.SYMBOL_TRADE_MODE_FULL,
            )
            if kind == "monitor":
                if (
                    symbol != "XAUUSDm"
                    or account.currency != "USD"
                    or not isinstance(positions, tuple)
                    or not isinstance(orders, tuple)
                    or account.margin < 0
                ):
                    raise DiagnosticError(Reason.READ)
                return dict(
                    _tick_ms=quote["sequence"],
                    tickMs=quote["sequence"],
                    source="DEMO_BROKER",
                    symbol=symbol,
                    currency="USD",
                    executionEnabled=False,
                    balance=number(account.balance, False),
                    equity=number(account.equity, False),
                    freeMargin=number(account.margin_free, False),
                    margin=number(account.margin, False),
                    positions=len(positions),
                    orders=len(orders),
                    checks=checks,
                    volumeMin=spec["volumeMin"],
                    volumeMax=spec["volumeMax"],
                    volumeStep=spec["volumeStep"],
                    tickSize=spec["tickSize"],
                    tickLoss=number(info.trade_tick_value_loss),
                )
            return dict(
                _tick_ms=quote["sequence"],
                mode="DEMO",
                readOnly=True,
                executionEnabled=False,
                capturedAt=spec["capturedAt"],
                specVersion=spec["version"],
                checks=checks,
            )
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
        if tick is None:
            raise DiagnosticError(Reason.MISSING)
        if type(tick.time_msc) is not int or tick.time_msc <= 0:
            raise DiagnosticError(Reason.INVALID)
        if tick.time_msc > now:
            raise DiagnosticError(Reason.FUTURE)
        if now - tick.time_msc > 3000:
            raise DiagnosticError(Reason.STALE)
        if Decimal(number(tick.bid)) > Decimal(number(tick.ask)):
            raise DiagnosticError(Reason.INVALID)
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
