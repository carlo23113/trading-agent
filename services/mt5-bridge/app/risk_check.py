"""Local hypothetical valuation only. No risk approval or execution authority."""

from decimal import Decimal as D
from typing import Any

from .adapter import DemoReads, DiagnosticError, Reason, number


def restriction_report(reader: DemoReads) -> dict[str, Any]:
    """Check two verified terminal samples independently of market data."""
    with reader.lock:
        if reader.expected.symbol != "XAUUSDm":
            raise DiagnosticError(Reason.SYMBOL)
        samples = []
        for _ in range(2):
            account, terminal = reader._verified_state()
            samples.append(
                (
                    getattr(terminal, "trade_allowed", None),
                    getattr(terminal, "tradeapi_disabled", None),
                    getattr(account, "trade_allowed", None),
                )
            )
        a, b = samples
        if type(a[1]) is not bool or type(b[1]) is not bool:
            status = "UNKNOWN"
        elif a[1] != b[1]:
            status = "CHANGED"
        else:
            status = "SET" if a[1] else "NOT_SET"
        return dict(
            source="DEMO_BROKER",
            symbol=reader.expected.symbol,
            executionEnabled=False,
            pythonRestriction=status,
            accountTradingOff=a[2] is False and b[2] is False,
            checks=dict(
                automatedTradingOff=a[0] is False and b[0] is False,
                externalPythonTradingOff=status == "SET",
            ),
        )


def permitted(flags: dict[str, Any], account_only: bool) -> bool:
    if flags["checks"]["automatedTradingOff"] is not True:
        return False
    if account_only is True:
        return flags["accountTradingOff"] is True and flags["pythonRestriction"] in (
            "SET",
            "NOT_SET",
        )
    return account_only is False and flags["checks"]["externalPythonTradingOff"] is True


def guarded(
    reader: DemoReads, account_only: bool, python_off: bool, tick_ms: int | None = None
) -> None:
    account, terminal = reader._verified_state()
    if tick_ms is not None and not 0 <= reader.clock() - tick_ms <= 3000:
        raise DiagnosticError(Reason.EXPIRED)
    if (
        getattr(terminal, "trade_allowed", None) is not False
        or getattr(terminal, "tradeapi_disabled", None) is not python_off
        or (account_only and getattr(account, "trade_allowed", None) is not False)
        or account.currency != "USD"
    ):
        raise DiagnosticError(Reason.PERMISSIONS)


def snapshot(reader: DemoReads, account_only: bool, python_off: bool) -> dict[str, Any]:
    guarded(reader, account_only, python_off)
    spec = reader.read("instruments")
    quote = reader.read("quotes")
    account = reader.read("account")
    check = reader.read("demo-check")
    if (
        not isinstance(spec, dict)
        or not isinstance(quote, dict)
        or not isinstance(account, dict)
        or not isinstance(check, dict)
    ):
        raise DiagnosticError(Reason.READ)
    if spec["marginCurrency"] != "USD" and not (
        account_only and spec["marginCurrency"] == "XAU"
    ):
        raise DiagnosticError(Reason.MARGIN)
    if (
        spec["brokerSymbol"] != "XAUUSDm"
        or spec["version"] != check["specVersion"]
        or check["pythonRestriction"] != ("SET" if python_off else "NOT_SET")
        or not all(
            check["checks"].get(k) is True
            for k in (
                "usdHedging",
                "flat",
                "marketExecution",
                "fillOrKill",
                "attachedProtection",
                "fullSymbolMode",
                "automatedTradingOff",
            )
        )
    ):
        raise DiagnosticError(Reason.CONTRACT)
    if (
        account["currency"] != "USD"
        or D(account["availableMargin"]) <= 0
        or D(account["marginUsed"]) != 0
        or D(account["balance"]) != D(account["equity"])
    ):
        raise DiagnosticError(Reason.ACCOUNT)
    guarded(reader, account_only, python_off)
    return dict(
        spec=spec["version"],
        marginCurrency=spec["marginCurrency"],
        volume=spec["volumeMin"],
        maximum=spec["volumeMax"],
        step=spec["volumeStep"],
        tick=spec["tickSize"],
        bid=quote["bid"],
        ask=quote["ask"],
        sequence=quote["sequence"],
        equity=account["equity"],
        free=account["availableMargin"],
    )


def risk_check(reader: DemoReads, *, account_only: bool = False) -> dict[str, Any]:
    with reader.lock:
        flags = restriction_report(reader)
        if not permitted(flags, account_only):
            raise DiagnosticError(Reason.PERMISSIONS)
        python_off = flags["pythonRestriction"] == "SET"
        before = snapshot(reader, account_only, python_off)
        mt = reader.mt
        bid, ask, tick, volume = map(
            D, (before["bid"], before["ask"], before["tick"], before["volume"])
        )
        if (
            volume > D(before["maximum"])
            or volume % D(before["step"])
            or bid % tick
            or ask % tick
            or type(mt.ORDER_TYPE_BUY) is not int
            or mt.ORDER_TYPE_BUY != 0
            or type(mt.ORDER_TYPE_SELL) is not int
            or mt.ORDER_TYPE_SELL != 1
        ):
            raise DiagnosticError(Reason.GRID)
        estimates = {}
        for name, side, direction in (
            ("BUY", mt.ORDER_TYPE_BUY, 1),
            ("SELL", mt.ORDER_TYPE_SELL, -1),
        ):
            entry = (ask if direction == 1 else bid) + direction * tick
            close = (bid if direction == 1 else ask) - direction * 11 * tick
            if any(x <= 0 or D(str(float(x))) != x for x in (volume, entry, close)):
                raise DiagnosticError(Reason.READ)
            args = (side, "XAUUSDm", float(volume), float(entry))
            guarded(reader, account_only, python_off, before["sequence"])
            loss = -D(number(mt.order_calc_profit(*args, float(close)), False))
            guarded(reader, account_only, python_off, before["sequence"])
            margin = number(mt.order_calc_margin(*args))
            estimates[name] = dict(
                entry=number(entry),
                exit=number(close),
                priceLoss=number(loss),
                margin=margin,
            )
        after = snapshot(reader, account_only, python_off)
        if after != before:
            if any(after[k] != before[k] for k in ("sequence", "bid", "ask")):
                raise DiagnosticError(Reason.MOVED)
            raise DiagnosticError(Reason.STATE)
        if not 0 <= reader.clock() - before["sequence"] <= 3000:
            raise DiagnosticError(Reason.EXPIRED)
        return dict(
            source="DEMO_BROKER",
            scenario="HYPOTHETICAL",
            guard="ACCOUNT_TRADING_OFF" if account_only else "PYTHON_TRADING_OFF",
            pythonRestriction=flags["pythonRestriction"],
            symbol="XAUUSDm",
            tickMs=before["sequence"],
            specVersion=before["spec"],
            currency="USD",
            instrumentMarginCurrency=before["marginCurrency"],
            quantity=before["volume"],
            tickSize=before["tick"],
            adverseTicks=10,
            slippageTicksPerSide=1,
            feesAndFinancingIncluded=False,
            estimates=estimates,
            executionEnabled=False,
        )
