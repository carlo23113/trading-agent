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
