from types import SimpleNamespace as NS
from unittest.mock import Mock
import pytest
from fastapi.testclient import TestClient
from app.adapter import DemoReads, Identity
from app.main import create_app
from app import local_check
import json

now = 1800000001000
token = "f" * 40


@pytest.mark.parametrize(
    "fault", ["none", "missing", "switch", "expired", "nonusd", "badFolder"]
)
def test_monitor_snapshot(mt, tmp_path, monkeypatch, fault):
    a = mt.account_info.return_value
    a.margin_mode = 2
    mt.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING = 2
    mt.SYMBOL_TRADE_EXECUTION_MARKET = 2
    mt.SYMBOL_TRADE_MODE_FULL = 4
    vars(mt.symbol_info.return_value).update(
        name="XAUUSDm",
        trade_exemode=2,
        order_mode=49,
        trade_mode=4,
        trade_tick_value_loss=1,
    )
    terminal = mt.terminal_info.return_value
    terminal.data_path = "a" * 32
    terminal.trade_allowed = False
    terminal.tradeapi_disabled = False
    mt.positions_get.return_value = (NS(ticket=777),)
    if fault == "missing":
        mt.positions_get.return_value = None
    if fault == "switch":
        mt.account_info.side_effect = [a, NS(trade_mode=2)]
    if fault == "nonusd":
        a.currency = "EUR"
    if fault == "expired":
        mt.symbol_info_tick.return_value.time_msc = now - 3001
    if fault == "badFolder":
        terminal.data_path = "../escape"
    reader = DemoReads(
        mt,
        Identity(mode="DEMO", login=123, server="sandbox", symbol="XAUUSDm"),
        lambda: now,
    )
    if fault == "none":

        def inspect(_):
            raw = (tmp_path / ("A" * 32 + ".json")).read_text()
            row = json.loads(raw)
            assert (
                row["positions"] == 1
                and row["orders"] == 0
                and not row["checks"]["flat"]
            )
            assert row["pythonRestriction"] == "NOT_SET" and not row["executionEnabled"]
            assert row["freeMargin"] == "20"
            assert all(
                k not in raw
                for k in ("login", "server", "ticket", "sandbox", "_folder")
            )
            raise KeyboardInterrupt

        monkeypatch.setattr(local_check, "time", NS(sleep=inspect))
        with pytest.raises(KeyboardInterrupt):
            local_check.publish(reader, tmp_path)
    else:
        with pytest.raises((PermissionError, ValueError)):
            reader.read("monitor")
    assert not list(tmp_path.iterdir())
    mt.order_send.assert_not_called()
    mt.order_check.assert_not_called()


@pytest.fixture
def api(mt: Mock) -> TestClient:
    reader = DemoReads(
        mt,
        Identity(mode="DEMO", login=123, server="sandbox", symbol="XAUUSD.demo"),
        lambda: now,
    )
    return TestClient(
        create_app(reader, token), headers={"Authorization": "Bearer " + token}
    )


def test_closed_only(api: TestClient, mt: Mock) -> None:
    assert api.get("/internal/v1/bars?count=1").json()[0]["closed"]
    mt.copy_rates_from_pos.assert_called_once_with("XAUUSD.demo", 5, 1, 1)
    assert api.get("/internal/v1/instruments").json()["contractSize"] == "12"
    assert api.get("/internal/v1/quotes").json()["source"] == "DEMO_BROKER"
    assert api.get("/internal/v1/account").json()["accountId"] == "demo-1"
    assert api.post("/internal/v1/execute").status_code == 405
    assert (
        api.get(
            "/internal/v1/account", headers={"Authorization": "invalid"}
        ).status_code
        == 401
    )


@pytest.mark.parametrize(
    "issue",
    [
        "real",
        "server",
        "login",
        "switch",
        "offline",
        "stale",
        "alias",
        "forming",
        "inverted",
    ],
)
def test_denied(api: TestClient, mt: Mock, issue: str) -> None:
    a = mt.account_info.return_value
    if issue == "real":
        a.trade_mode = 2
    if issue == "server":
        a.server = "other"
    if issue == "login":
        a.login = 1
    if issue == "switch":
        mt.account_info.side_effect = [a, NS(trade_mode=2)]
    if issue == "offline":
        mt.terminal_info.return_value.connected = False
    if issue == "alias":
        mt.symbol_info.return_value.name = "GOLD"
    if issue == "stale":
        mt.symbol_info_tick.return_value.time_msc = now - 3001
    if issue == "inverted":
        mt.symbol_info_tick.return_value.ask = 99
    if issue == "forming":
        mt.copy_rates_from_pos.return_value[0]["time"] += 300
    path = "bars?count=1" if issue == "forming" else "quotes"
    assert api.get("/internal/v1/" + path).status_code == 503


@pytest.mark.parametrize(
    "fault",
    [
        "none",
        "flat",
        "usdHedging",
        "marketExecution",
        "fillOrKill",
        "attachedProtection",
        "fullSymbolMode",
        "automatedTradingOff",
        "externalPythonTradingOff",
        "missingPermission",
        "numericPermission",
        "pythonEnabledAtEnd",
        "algoEnabledAtEnd",
        "expiredAtEnd",
        "missingTick",
        "futureTick",
        "disconnected",
        "untrustedError",
        "identity",
        "quote",
        "metadata",
    ],
)
def test_sanitized_windows_demo_check(mt: Mock, fault: str):
    mt.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING = 2
    mt.SYMBOL_TRADE_EXECUTION_MARKET = 2
    mt.SYMBOL_TRADE_MODE_FULL = 4
    a = mt.account_info.return_value
    a.margin_mode = 2
    info = mt.symbol_info.return_value
    vars(info).update(name="XAUUSDm", trade_exemode=2, order_mode=49, trade_mode=4)
    mt.terminal_info.return_value.trade_allowed = False
    terminal = mt.terminal_info.return_value
    terminal.tradeapi_disabled = True
    if fault == "externalPythonTradingOff":
        terminal.tradeapi_disabled = False
    if fault == "missingPermission":
        del terminal.tradeapi_disabled
    if fault == "numericPermission":
        terminal.tradeapi_disabled = 1
    if fault in ("pythonEnabledAtEnd", "algoEnabledAtEnd"):
        mt.terminal_info.side_effect = [
            terminal,
            NS(
                connected=True,
                trade_allowed=fault == "algoEnabledAtEnd",
                tradeapi_disabled=fault != "pythonEnabledAtEnd",
            ),
        ]
    if fault == "flat":
        mt.positions_get.return_value = None
    if fault == "usdHedging":
        a.margin_mode = 0
    if fault == "marketExecution":
        info.trade_exemode = 1
    if fault == "fillOrKill":
        info.filling_mode = 2
    if fault == "attachedProtection":
        info.order_mode = 1
    if fault == "fullSymbolMode":
        info.trade_mode = 0
    if fault == "automatedTradingOff":
        mt.terminal_info.return_value.trade_allowed = True
    if fault == "identity":
        mt.account_info.side_effect = [a, NS(trade_mode=2)]
    if fault == "quote":
        mt.symbol_info_tick.return_value.time_msc = now - 4000
    if fault == "missingTick":
        mt.symbol_info_tick.return_value = None
    if fault == "futureTick":
        mt.symbol_info_tick.return_value.time_msc = now + 1
    if fault == "disconnected":
        mt.terminal_info.return_value.connected = False
    if fault == "untrustedError":
        mt.symbol_info_tick.side_effect = RuntimeError("synthetic-private-login")
    if fault == "metadata":
        info.currency_base = "EUR"
    reader = DemoReads(
        mt,
        Identity(mode="DEMO", login=123, server="sandbox", symbol="XAUUSDm"),
        lambda: now + (4000 if fault == "expiredAtEnd" and mt.orders_get.called else 0),
    )
    client = TestClient(create_app(reader, token))
    path = "/internal/v1/demo-check"
    assert client.get(path).status_code == 401
    res = client.get(path, headers={"Authorization": "Bearer " + token})
    mt.order_send.assert_not_called()
    mt.order_check.assert_not_called()
    failures = {
        "identity": ["DEMO_IDENTITY_UNVERIFIED"],
        "quote": ["QUOTE_STALE"],
        "metadata": ["SYMBOL_UNAVAILABLE"],
        "expiredAtEnd": ["QUOTE_EXPIRED_DURING_READ"],
        "missingTick": ["QUOTE_MISSING"],
        "futureTick": ["QUOTE_AHEAD_OF_CLOCK"],
        "disconnected": ["TERMINAL_DISCONNECTED"],
        "untrustedError": [],
    }
    if fault in failures:
        assert res.status_code == 503
        assert res.json()["details"] == failures[fault]
        assert "synthetic-private-login" not in res.text
        return
    assert res.status_code == 200
    data = res.json()
    assert set(data) == {
        "mode",
        "executionEnabled",
        "readOnly",
        "capturedAt",
        "checks",
        "specVersion",
        "pythonRestriction",
    }
    assert data["readOnly"] and not data["executionEnabled"]
    assert "externalPythonTradingOff" in data["checks"]
    assert data["pythonRestriction"] == {
        "missingPermission": "UNKNOWN",
        "numericPermission": "UNKNOWN",
        "pythonEnabledAtEnd": "CHANGED",
        "externalPythonTradingOff": "NOT_SET",
    }.get(fault, "SET")
    if fault in ("missingPermission", "numericPermission", "pythonEnabledAtEnd"):
        fault = "externalPythonTradingOff"
    if fault == "algoEnabledAtEnd":
        fault = "automatedTradingOff"
    assert all(type(v) is bool for v in data["checks"].values())
    assert [k for k, v in data["checks"].items() if not v] == (
        [] if fault == "none" else [fault]
    )
