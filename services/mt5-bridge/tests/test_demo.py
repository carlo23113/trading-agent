from types import SimpleNamespace as NS
from unittest.mock import Mock
import pytest
from fastapi.testclient import TestClient
from app.adapter import DemoReads, Identity
from app.main import create_app

now = 1800000001000
token = "f" * 40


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
    if fault == "metadata":
        info.currency_base = "EUR"
    reader = DemoReads(
        mt,
        Identity(mode="DEMO", login=123, server="sandbox", symbol="XAUUSDm"),
        lambda: now,
    )
    client = TestClient(create_app(reader, token))
    path = "/internal/v1/demo-check"
    assert client.get(path).status_code == 401
    res = client.get(path, headers={"Authorization": "Bearer " + token})
    mt.order_send.assert_not_called()
    mt.order_check.assert_not_called()
    if fault in ("identity", "quote", "metadata"):
        assert res.status_code == 503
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
    }
    assert data["readOnly"] and not data["executionEnabled"]
    assert all(type(v) is bool for v in data["checks"].values())
    assert [k for k, v in data["checks"].items() if not v] == (
        [] if fault == "none" else [fault]
    )
