"""Synthetic read-only MT5 valuation. No terminal initialization."""

from decimal import InvalidOperation
from unittest.mock import call
import pytest
from app.adapter import DemoReads, Identity
from app.risk_check import risk_check

NOW = 1800000001000


@pytest.fixture
def reader(mt):
    mt.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING = 2
    mt.SYMBOL_TRADE_MODE_FULL = 4
    mt.SYMBOL_TRADE_EXECUTION_MARKET = 2
    mt.ORDER_TYPE_BUY = 0
    mt.ORDER_TYPE_SELL = 1
    mt.account_info.return_value.margin_mode = 2
    vars(mt.terminal_info.return_value).update(
        trade_allowed=False, tradeapi_disabled=True
    )
    vars(mt.symbol_info.return_value).update(
        name="XAUUSDm", order_mode=49, trade_exemode=2, trade_mode=4
    )
    mt.symbol_info_tick.return_value.ask = 100.02
    mt.order_calc_profit.return_value = -0.14
    mt.order_calc_margin.return_value = 5.25
    yield DemoReads(
        mt,
        Identity(mode="DEMO", login=123, server="sandbox", symbol="XAUUSDm"),
        lambda: NOW,
    )
    mt.order_check.assert_not_called()
    mt.order_send.assert_not_called()


def test_synthetic_two_sided_valuation(reader, mt):
    report = risk_check(reader)
    assert report["executionEnabled"] is False
    assert report["feesAndFinancingIncluded"] is False
    assert report["scenario"] == "HYPOTHETICAL"
    assert report["estimates"]["BUY"]["priceLoss"] == "0.14"
    assert report["estimates"]["SELL"]["margin"] == "5.25"
    assert "sandbox" not in str(report)
    assert mt.order_calc_profit.call_args_list == [
        call(0, "XAUUSDm", 0.01, 100.03, 99.89),
        call(1, "XAUUSDm", 0.01, 99.99, 100.13),
    ]
    assert mt.order_calc_margin.call_args_list == [
        call(0, "XAUUSDm", 0.01, 100.03),
        call(1, "XAUUSDm", 0.01, 99.99),
    ]


@pytest.mark.parametrize(
    "method,field,value",
    [
        ("terminal_info", "trade_allowed", True),
        ("terminal_info", "tradeapi_disabled", False),
        ("terminal_info", "tradeapi_disabled", None),
        ("account_info", "trade_mode", 2),
        ("account_info", "currency", "EUR"),
        ("account_info", "margin", 1),
        ("symbol_info", "name", "XAUUSD"),
        ("symbol_info", "volume_step", 0.02),
        ("symbol_info", "currency_margin", "EUR"),
        ("symbol_info_tick", "time_msc", NOW - 3001),
    ],
)
def test_reject_before_valuation(reader, mt, method, field, value):
    setattr(getattr(mt, method).return_value, field, value)
    with pytest.raises((PermissionError, ValueError)):
        risk_check(reader)
    mt.order_calc_profit.assert_not_called()
    mt.order_calc_margin.assert_not_called()


@pytest.mark.parametrize(
    "method,value",
    [
        ("profit", None),
        ("profit", 0),
        ("profit", 1),
        ("profit", float("nan")),
        ("margin", None),
        ("margin", 0),
        ("margin", float("inf")),
    ],
)
def test_invalid_estimate(reader, mt, method, value):
    getattr(mt, "order_calc_" + method).return_value = value
    with pytest.raises((InvalidOperation, ValueError)):
        risk_check(reader)


@pytest.mark.parametrize(
    "change",
    ["tick", "account", "restriction", "spec", "position", "equity", "expired"],
)
def test_changed_evidence(reader, mt, change):
    def move(*args):
        if change == "tick":
            mt.symbol_info_tick.return_value.ask = 100.03
        if change == "account":
            mt.account_info.return_value.login = 456
        if change == "restriction":
            mt.terminal_info.return_value.tradeapi_disabled = False
        if change == "spec":
            mt.symbol_info.return_value.trade_contract_size = 100
        if change == "position":
            mt.positions_get.return_value = (object(),)
        if change == "equity":
            mt.account_info.return_value.margin_free = 15
        if change == "expired":
            reader.clock = lambda: NOW + 3100
        return -0.14

    mt.order_calc_profit.side_effect = move
    with pytest.raises((PermissionError, ValueError)):
        risk_check(reader)
    if change in ("account", "restriction", "expired"):
        mt.order_calc_margin.assert_not_called()


@pytest.mark.parametrize("account_only", [False, True])
@pytest.mark.parametrize("restricted", [False, True])
def test_local_risk_command(reader, mt, monkeypatch, capsys, restricted, account_only):
    mt.account_info.return_value.trade_allowed = not restricted
    mt.terminal_info.return_value.tradeapi_disabled = restricted and not account_only
    from contextlib import nullcontext
    import json
    from types import SimpleNamespace
    from app import local_check

    monkeypatch.setattr(
        local_check,
        "sys",
        SimpleNamespace(
            argv=["check", "--account-risk-check" if account_only else "--risk-check"],
            platform="win32",
            stdin=SimpleNamespace(isatty=lambda: True),
        ),
    )
    monkeypatch.setattr(local_check, "os", SimpleNamespace(environ={}, getenv={}.get))
    monkeypatch.setattr(local_check, "identity_file", lambda: None)
    monkeypatch.setattr(local_check, "demo_identity", lambda *args: ("123", "sandbox"))
    monkeypatch.setattr(
        local_check, "checks", lambda: {"synthetic": True, "tlsFilesPresent": False}
    )
    monkeypatch.setattr(local_check, "connected_terminal", lambda: nullcontext(reader))
    monkeypatch.setattr("builtins.input", lambda prompt: "NO")
    assert local_check.main() == 2
    monkeypatch.setattr("builtins.input", lambda prompt: "DEMO")
    if not restricted:
        mt.symbol_info_tick.return_value = None
        assert local_check.main() == 1
        blocked = json.loads(capsys.readouterr().out)
        assert (
            blocked["valuation"] == "BLOCKED"
            and blocked["pythonRestriction"] == "NOT_SET"
        )
        mt.symbol_info_tick.assert_not_called()
        mt.order_calc_profit.assert_not_called()
        mt.order_calc_margin.assert_not_called()
        return
    assert local_check.main() == 0
    assert json.loads(capsys.readouterr().out)["executionEnabled"] is False


@pytest.mark.parametrize(
    "flags,status",
    [
        ((True, False), "CHANGED"),
        ((None, True), "UNKNOWN"),
        ((1, 1), "UNKNOWN"),
        ((True, True), "SET"),
    ],
)
def test_restrictions_without_market_data(reader, mt, flags, status):
    from types import SimpleNamespace
    from app.risk_check import restriction_report

    mt.terminal_info.side_effect = [
        SimpleNamespace(connected=True, trade_allowed=i == 1, tradeapi_disabled=x)
        for i, x in enumerate(flags)
    ]
    result = restriction_report(reader)
    assert result["pythonRestriction"] == status
    assert result["checks"]["automatedTradingOff"] is False
    mt.symbol_info_tick.assert_not_called()
    mt.order_calc_margin.assert_not_called()
    mt.order_calc_profit.assert_not_called()


def test_separate_account_guard(reader, mt):
    mt.account_info.return_value.trade_allowed = False
    mt.account_info.return_value.trade_expert = True
    mt.terminal_info.return_value.tradeapi_disabled = False
    with pytest.raises(ValueError):
        risk_check(reader)
    mt.order_calc_profit.assert_not_called()
    result = risk_check(reader, account_only=True)
    assert result["guard"] == "ACCOUNT_TRADING_OFF"
    assert result["pythonRestriction"] == "NOT_SET"
    assert result["executionEnabled"] is False


@pytest.mark.parametrize(
    "permission,algo,python",
    [
        (True, False, False),
        (True, False, True),
        (0, False, False),
        (None, False, False),
        (False, True, False),
        (False, False, None),
    ],
)
def test_account_guard_fail_closed(reader, mt, permission, algo, python):
    mt.account_info.return_value.trade_allowed = permission
    mt.terminal_info.return_value.trade_allowed = algo
    mt.terminal_info.return_value.tradeapi_disabled = python
    with pytest.raises(ValueError):
        risk_check(reader, account_only=True)
    mt.order_calc_profit.assert_not_called()
    mt.order_calc_margin.assert_not_called()


@pytest.mark.parametrize("stage", ["profit", "margin"])
def test_revoke_account_guard(reader, mt, stage):
    mt.account_info.return_value.trade_allowed = False
    mt.terminal_info.return_value.tradeapi_disabled = False

    def change(*args):
        mt.account_info.return_value.trade_allowed = True
        return -1 if stage == "profit" else 1

    getattr(mt, "order_calc_" + stage).side_effect = change
    with pytest.raises(ValueError):
        risk_check(reader, account_only=True)
    if stage == "profit":
        mt.order_calc_margin.assert_not_called()


@pytest.mark.parametrize("currency", ["XAU", "EUR"])
def test_account_margin_currency(reader, mt, currency):
    mt.account_info.return_value.trade_allowed = False
    mt.symbol_info.return_value.currency_margin = currency
    with pytest.raises(ValueError, match="MARGIN_CURRENCY_UNSUPPORTED"):
        risk_check(reader)
    if currency == "XAU":
        report = risk_check(reader, account_only=True)
        assert report["instrumentMarginCurrency"] == "XAU"
        assert report["currency"] == "USD"
    else:
        with pytest.raises(ValueError, match="MARGIN_CURRENCY_UNSUPPORTED"):
            risk_check(reader, account_only=True)
        mt.order_calc_margin.assert_not_called()
