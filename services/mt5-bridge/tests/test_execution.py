import hmac
import json
import sqlite3
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import Mock

import pytest

from app.adapter import DemoReads, Identity
from app.commands import Intent, Policy
from app.execution import DemoExecutor

NOW = 1800000001000
KEY = bytes(range(32))


class Rig:
    def __init__(self, mt: Mock, path: Path, symbol: str = "XAUUSD.demo"):
        self.mt = mt
        self.path = path
        self.now = NOW
        for name, value in dict(
            ACCOUNT_MARGIN_MODE_RETAIL_HEDGING=2,
            SYMBOL_TRADE_MODE_FULL=4,
            SYMBOL_TRADE_EXECUTION_MARKET=2,
            ORDER_TYPE_BUY=0,
            ORDER_TYPE_SELL=1,
            TRADE_ACTION_DEAL=1,
            ORDER_TIME_GTC=0,
            ORDER_FILLING_FOK=0,
            DEAL_ENTRY_IN=0,
            DEAL_ENTRY_OUT=1,
            ORDER_STATE_REJECTED=5,
            ORDER_STATE_PLACED=1,
            ORDER_STATE_PARTIAL=3,
            ORDER_STATE_FILLED=4,
            ORDER_STATE_CANCELED=2,
            ORDER_STATE_EXPIRED=6,
        ).items():
            setattr(mt, name, value)
        self.account = mt.account_info.return_value
        vars(self.account).update(
            equity=10000,
            balance=10000,
            margin_free=10000,
            margin_mode=2,
            leverage=20,
            trade_allowed=True,
            trade_expert=True,
        )
        self.info = mt.symbol_info.return_value
        vars(self.info).update(
            trade_mode=4, trade_exemode=2, order_mode=49, trade_contract_size=100
        )
        vars(mt.terminal_info.return_value).update(
            trade_allowed=True, tradeapi_disabled=False
        )
        mt.symbol_info_tick.return_value.ask = 100.02
        mt.order_calc_profit.side_effect = lambda side, symbol, vol, entry, exit: round(
            (exit - entry) * (1 if side == 0 else -1) * 100 * vol, 2
        )
        mt.order_calc_margin.return_value = 100
        mt.order_check.return_value = NS(retcode=0)
        mt.order_send.side_effect = self.fill
        mt.history_deals_get.return_value = ()
        mt.history_orders_get.return_value = ()
        self.reader = DemoReads(
            mt,
            Identity(login=123, mode="DEMO", server="sandbox", symbol=symbol),
            lambda: self.now,
        )
        spec = self.reader.read("instruments")
        assert isinstance(spec, dict)
        self.policy = Policy(
            policyHash="b" * 64,
            specVersion=spec["version"],
            magic=8101,
            maxLots="0.1",
            maxNotional="1100",
            minFreeMargin="500",
            minMarginLevel="200",
            maxSpreadTicks=5,
            slipTicks=1,
            maxAgeMs=1000,
            maxLeverage=20,
            maxLoss="25",
            minRoundTripCosts="1",
        )
        self.restart()
        self.executor.authorize(self.executor.journal.epoch, NOW + 20000)
        self.i = Intent(
            mode="DEMO",
            accountId="demo-1",
            identityHash=self.executor.identity,
            symbol=symbol,
            operation="OPEN",
            intentId="1" * 64,
            snapshotId="2" * 64,
            candidateId="3" * 64,
            riskCheckId="4" * 64,
            policyHash=self.policy.policyHash,
            specVersion=self.policy.specVersion,
            magic=8101,
            stopEpoch=1,
            session=self.executor.session,
            issuedAt=NOW,
            expiresAt=NOW + 5000,
            side="BUY",
            quantity="0.1",
            entryMin="99.95",
            entryMax="100.05",
            stopLoss="99",
            takeProfit="103",
            totalCosts="1",
            reservedLoss="12",
            marginLimit="120",
        )
        self.count = 0

    def restart(self):
        if hasattr(self, "executor"):
            self.executor.journal.db.close()
        self.executor = DemoExecutor(self.reader, self.policy, self.path, KEY)

    def fill(self, req, vol=0.1):
        side = req["type"]
        self.order = NS(
            ticket=40,
            state=4 if vol == 0.1 else 2,
            symbol=self.i.symbol,
            type=side,
            magic=8101,
            volume_initial=0.1,
            volume_current=round(0.1 - vol, 2),
            time_setup_msc=NOW,
            comment=req["comment"],
        )
        self.pos = NS(
            identifier=50,
            ticket=51,
            magic=8101,
            symbol=self.i.symbol,
            type=side,
            volume=vol,
            sl=req["sl"],
            tp=req["tp"],
        )
        self.deal = NS(
            ticket=60,
            order=40,
            position_id=50,
            symbol=self.i.symbol,
            type=side,
            magic=8101,
            entry=0,
            volume=vol,
            price=100.01,
            time_msc=NOW,
            commission=-0.25,
            fee=0,
            swap=0,
            profit=0,
        )
        self.mt.positions_get.return_value = (self.pos,)
        self.mt.history_orders_get.return_value = (self.order,)
        self.mt.history_deals_get.return_value = (self.deal,)
        return NS(
            order=40,
            deal=60,
            retcode=10009 if vol == 0.1 else 10010,
            price=100.01,
            volume=vol,
        )

    def signed(self, action="execute", **changes):
        self.count += 1
        body = json.dumps(
            dict(
                action=action,
                nonce=f"{self.count:064x}",
                issuedAt=self.now,
                intent={**self.i.model_dump(), **changes},
            ),
            separators=(",", ":"),
        ).encode()
        return body, hmac.digest(KEY, body, "sha256").hex(), action

    def call(self, action="execute", **changes):
        return self.executor.handle(*self.signed(action, **changes))


@pytest.fixture
def rig(mt: Mock, tmp_path: Path, monkeypatch, request):
    for key in ("MT5_READ_ONLY", "ALLOW_LIVE_TRADING", "LIVE_EXECUTION_COMPILED"):
        monkeypatch.setenv(key, "false")
    monkeypatch.setenv("TRADING_MODE", "DEMO")
    symbol = getattr(request, "param", "XAUUSD.demo")
    mt.symbol_info.return_value.name = symbol
    rig = Rig(mt, tmp_path / "demo.sqlite", symbol)
    yield rig
    rig.executor.journal.db.close()


@pytest.mark.parametrize(
    "fault",
    [
        "real",
        "netting",
        "server",
        "login",
        "unavailable",
        "margin",
        "loss",
        "spread",
        "stale",
        "spec",
        "permission",
        "external",
        "position",
        "epoch",
        "lease",
        "changed_quote",
        "switch",
        "halt",
        "cost",
        "slippage",
        "step",
        "magic",
        "session",
        "identity",
        "policy",
        "wrong_mode",
        "forged",
        "future",
        "nonce",
        "unknown_key",
    ],
)
def test_no_send(rig: Rig, fault: str):
    mt = rig.mt
    edits = {}
    if fault == "real":
        rig.account.trade_mode = 2
    if fault == "netting":
        rig.account.margin_mode = 0
    if fault == "server":
        rig.account.server = "wrong"
    if fault == "login":
        rig.account.login = 999
    if fault == "unavailable":
        mt.positions_get.return_value = None
    if fault == "margin":
        mt.order_calc_margin.return_value = 999
    if fault == "loss":
        mt.order_calc_profit.side_effect = lambda *_: -100
    if fault == "spread":
        mt.symbol_info_tick.return_value.ask = 101
    if fault == "stale":
        mt.symbol_info_tick.return_value.time_msc -= 5000
    if fault == "spec":
        rig.info.volume_max = 2
    if fault == "permission":
        mt.terminal_info.return_value.tradeapi_disabled = True
    if fault == "external":
        mt.orders_get.return_value = (NS(),)
    if fault == "position":
        mt.positions_get.return_value = (NS(),)
    if fault == "epoch":
        edits["stopEpoch"] = 2
    if fault == "lease":
        rig.now += 21000
    if fault == "halt":
        rig.executor.halt()
    if fault == "cost":
        edits["totalCosts"] = "0.01"
    if fault == "slippage":
        edits["entryMax"] = "100.02"
    if fault == "step":
        edits["quantity"] = "0.015"
    if fault == "magic":
        edits["magic"] = 42
    if fault == "session":
        edits["session"] = "9" * 64
    if fault == "identity":
        edits["identityHash"] = "a" * 64
    if fault == "policy":
        edits["policyHash"] = "e" * 64
    if fault == "wrong_mode":
        edits["mode"] = "LIVE"
    if fault == "future":
        edits["issuedAt"] = NOW + 1
    if fault == "unknown_key":
        edits["price"] = "100"
    if fault == "switch":
        mt.order_check.side_effect = lambda req: (
            setattr(rig.account, "trade_mode", 2) or NS(retcode=0)
        )
    if fault == "changed_quote":
        mt.order_check.side_effect = lambda req: (
            setattr(mt.symbol_info_tick.return_value, "ask", 100.03) or NS(retcode=0)
        )
    raw, signature, action = rig.signed(**edits)
    if fault == "forged":
        signature = "0" * 64
    if fault == "nonce":
        rig.now += 5001
    with pytest.raises((PermissionError, ValueError)):
        rig.executor.handle(raw, signature, action)
    mt.order_send.assert_not_called()


@pytest.mark.parametrize("rig", ["XAUUSDm"], indirect=True)
def test_suffix_preflight_only(rig: Rig):
    assert rig.call("preflight")["state"] == "CHECKED"
    assert rig.mt.order_check.call_args.args[0]["symbol"] == "XAUUSDm"
    for method in (rig.mt.symbol_info, rig.mt.symbol_info_tick):
        assert all(call.args == ("XAUUSDm",) for call in method.call_args_list)
    with pytest.raises(PermissionError, match="preflight only"):
        rig.call()
    with pytest.raises(PermissionError, match="Wrong scope"):
        rig.call("preflight", symbol="XAUUSD")
    rig.mt.order_check.assert_called_once()
    rig.mt.order_send.assert_not_called()


@pytest.mark.parametrize("rig", ["XAUUSDm"], indirect=True)
@pytest.mark.parametrize(
    "change",
    [
        dict(name="XAUUSD"),
        dict(currency_base="XAG"),
        dict(currency_profit="EUR"),
        dict(visible=False),
    ],
)
def test_suffix_second_read_mismatch(rig: Rig, change):
    rig.mt.symbol_info.side_effect = [rig.info, NS(**{**vars(rig.info), **change})]
    with pytest.raises(PermissionError):
        rig.call("preflight")
    rig.mt.order_check.assert_not_called()
    rig.mt.order_send.assert_not_called()


def test_preflight_and_filled_duplicate_ticket_change_close(rig: Rig):
    assert rig.call("preflight")["state"] == "CHECKED"
    rig.mt.order_send.assert_not_called()
    request = rig.signed()
    result = rig.executor.handle(*request)
    assert result["state"] == "FILLED" and result["protected"]
    assert result["deals"][0]["commission"] == "-0.25"
    assert rig.executor.handle(*request) == result
    rig.restart()
    assert rig.call() == result
    rig.pos.ticket = 55
    assert rig.call("reconcile")["positionTicket"] == 55
    rig.mt.positions_get.return_value = ()
    rig.mt.history_deals_get.return_value = (
        rig.deal,
        NS(
            **{
                **vars(rig.deal),
                "ticket": 61,
                "order": 41,
                "entry": 1,
                "type": 1,
                "profit": 12,
            }
        ),
    )
    assert rig.call("reconcile")["state"] == "CLOSED"
    rig.mt.order_send.assert_called_once()
    with pytest.raises(sqlite3.IntegrityError):
        rig.executor.journal.db.execute("DELETE FROM events")


def test_stop_missing(rig: Rig):
    def missing(req):
        reply = rig.fill(req)
        rig.pos.sl = 0
        return reply

    rig.mt.order_send.side_effect = missing
    assert rig.call()["state"] == "UNPROTECTED"
    assert not rig.executor.journal.enabled()


def test_partial_and_remainder(rig: Rig):
    rig.mt.order_send.side_effect = lambda req: rig.fill(req, 0.04)
    result = rig.call()
    assert result["state"] == "PARTIAL" and result["filled"] == "0.04"
    assert result["remaining"] == "0.04" and not result["remainderPending"]


@pytest.mark.parametrize("fault", ["timeout", "disconnect", "crash"])
def test_ambiguous_send_never_retried(rig: Rig, fault: str):
    def drop(req):
        rig.fill(req)
        if fault == "crash":
            raise SystemExit()
        if fault == "disconnect":
            rig.mt.terminal_info.return_value.connected = False
        raise TimeoutError()

    rig.mt.order_send.side_effect = drop
    if fault == "crash":
        with pytest.raises(SystemExit):
            rig.call()
    else:
        assert rig.call()["state"] == "UNKNOWN"
    rig.restart()
    rig.mt.terminal_info.return_value.connected = True
    assert rig.call()["state"] == "UNKNOWN"
    assert not rig.executor.journal.enabled()
    assert rig.call("reconcile")["state"] == "FILLED"
    rig.mt.order_send.assert_called_once()


@pytest.mark.parametrize("stage", ["CHECK", "SEND"])
def test_reject(rig: Rig, stage: str):
    if stage == "CHECK":
        rig.mt.order_check.return_value = NS(retcode=10016)
    else:
        rig.mt.order_send.side_effect = lambda req: NS(
            order=0, deal=0, volume=0, price=0, retcode=10019
        )
    result = rig.call()
    assert result["state"] == "REJECTED"
    assert rig.call() == result
    assert rig.mt.order_send.call_count == (stage == "SEND")


def test_private_routes_and_read_separation(rig: Rig):
    from fastapi.testclient import TestClient
    from app.main import create_app
    from app.private_api import executor_app

    raw, sig, route = rig.signed("preflight")
    path = "/internal/v1/" + route
    token = "e" * 64
    headers = {
        "Content-Type": "application/json",
        "X-Executor-Signature": sig,
        "Authorization": "Bearer " + token,
    }
    reader = TestClient(create_app(rig.reader, "r" * 64))
    assert reader.post(path, content=raw, headers=headers).status_code == 405
    private = executor_app(rig.executor, token)
    assert (
        TestClient(private).post(path, content=raw, headers=headers).status_code == 401
    )
    app = TestClient(private, base_url="https://testserver")
    for name in (
        "Forwarded",
        "X-Forwarded-For",
        "X-SSL-Client-Verify",
        "X-Client-Cert",
    ):
        assert (
            app.post(
                path, content=raw, headers={**headers, name: "untrusted"}
            ).status_code
            == 401
        )
    rig.mt.order_check.assert_not_called()
    assert (
        app.post(
            path,
            content=raw,
            headers={**headers, "Authorization": "Bearer " + "r" * 64},
        ).status_code
        == 401
    )
    assert app.post(path, content=raw + b" ", headers=headers).status_code == 401
    assert app.post(path, content=b"a" * 8193, headers=headers).status_code == 422
    assert (
        app.post(path + "?mode=LIVE", content=raw, headers=headers).status_code == 422
    )
    assert (
        app.post("/internal/v1/execute", content=raw, headers=headers).status_code
        == 401
    )
    assert app.post(path, content=raw, headers=headers).json()["state"] == "CHECKED"
    assert app.post(path, content=raw, headers=headers).status_code == 401
    assert (
        app.post("/internal/v1/start", content=raw, headers=headers).status_code == 422
    )
    rig.mt.order_send.assert_not_called()


def test_windows_diagnostic_does_not_load_terminal(monkeypatch, capsys):
    import sys
    from app.windows_check import main

    monkeypatch.setenv("MT5_PASSWORD", "secret-do-not-log")
    monkeypatch.setenv("TRADING_MODE", "LIVE")
    assert main() == 1
    raw = capsys.readouterr().out
    assert "secret-do-not-log" not in raw and "MetaTrader5" not in sys.modules
    assert not json.loads(raw)["brokerVerified"]


def test_duplicate_race_and_conflicting_terms(rig: Rig):
    from concurrent.futures import ThreadPoolExecutor

    requests = [rig.signed(), rig.signed()]
    with ThreadPoolExecutor(max_workers=2) as pool:
        answers = list(pool.map(lambda args: rig.executor.handle(*args), requests))
    assert answers[0] == answers[1]
    with pytest.raises(PermissionError):
        rig.call(takeProfit="104")
    rig.mt.order_send.assert_called_once()


def test_pending_order_cancelled_only_by_history(rig: Rig):
    def pending(req):
        reply = rig.fill(req)
        rig.order.state = rig.mt.ORDER_STATE_PLACED
        rig.order.volume_current = 0.1
        rig.mt.orders_get.return_value = (rig.order,)
        rig.mt.history_orders_get.return_value = ()
        rig.mt.history_deals_get.return_value = ()
        rig.mt.positions_get.return_value = ()
        reply.retcode = 10008
        reply.deal = 0
        reply.volume = reply.price = 0
        return reply

    rig.mt.order_send.side_effect = pending
    assert rig.call()["state"] == "PENDING"
    rig.order.state = rig.mt.ORDER_STATE_CANCELED
    rig.order.volume_current = 0.1
    rig.mt.orders_get.return_value = ()
    rig.mt.history_orders_get.return_value = (rig.order,)
    assert rig.call("reconcile")["state"] == "CANCELLED"
    rig.mt.order_send.assert_called_once()


@pytest.mark.parametrize(
    "flag", ["MT5_READ_ONLY", "ALLOW_LIVE_TRADING", "LIVE_EXECUTION_COMPILED"]
)
def test_flags_deny_execution(monkeypatch, rig: Rig, flag: str):
    monkeypatch.setenv(flag, "true")
    with pytest.raises(PermissionError):
        rig.call()
    rig.mt.order_send.assert_not_called()


def test_replay_nonce_different_action_and_duplicate_json(rig: Rig):
    raw, sig, action = rig.signed("preflight")
    rig.executor.handle(raw, sig, action)
    altered = raw.replace(b'"preflight"', b'"execute"')
    with pytest.raises(PermissionError):
        rig.executor.handle(
            altered, hmac.digest(KEY, altered, "sha256").hex(), "execute"
        )
    duplicate = b'{"action":"execute",' + raw[1:]
    with pytest.raises(ValueError):
        rig.executor.handle(
            duplicate, hmac.digest(KEY, duplicate, "sha256").hex(), action
        )
    rig.mt.order_send.assert_not_called()


def test_mirrored_sell(rig: Rig):
    result = rig.call(side="SELL", stopLoss="101", takeProfit="97")
    assert result["state"] == "FILLED" and result["observedSL"] == "101.0"
    assert rig.mt.order_send.call_args.args[0]["type"] == rig.mt.ORDER_TYPE_SELL


@pytest.mark.parametrize("invalid", [None, float("nan"), float("inf"), 0, -1])
def test_unknown_margin(rig: Rig, invalid):
    rig.mt.order_calc_margin.return_value = invalid
    with pytest.raises(Exception):
        rig.call()
    rig.mt.order_send.assert_not_called()


def test_duplicate_deals_and_missing_evidence_never_confirm_fill(rig: Rig):
    assert rig.call()["state"] == "FILLED"
    rig.mt.history_deals_get.return_value = (rig.deal, rig.deal)
    assert rig.call("reconcile")["state"] == "UNKNOWN"
    rig.mt.history_deals_get.return_value = ()
    rig.mt.positions_get.return_value = ()
    rig.order.state = rig.mt.ORDER_STATE_CANCELED
    rig.order.volume_current = 0.1
    assert rig.call("reconcile")["state"] == "UNKNOWN"
    rig.mt.order_send.assert_called_once()


def test_conflicting_position_and_wrong_target(rig: Rig):
    rig.call()
    rig.pos.tp = 104
    assert rig.call("reconcile")["state"] == "UNPROTECTED"
    rig.pos.identifier = 1234
    assert rig.call("reconcile")["state"] == "CONFLICT"


def test_restarted_executor_requires_new_session(rig: Rig):
    rig.restart()
    with pytest.raises(PermissionError):
        rig.call()
    rig.mt.order_send.assert_not_called()


def test_unconfirmed_timeout_and_duplicate_after_restart(rig: Rig):
    rig.mt.order_send.side_effect = lambda req: NS(
        retcode=10012, order=0, deal=0, price=0, volume=0
    )
    assert rig.call()["state"] == "UNKNOWN"
    rig.restart()
    assert rig.call("reconcile")["state"] == "UNKNOWN"
    assert rig.call()["state"] == "UNKNOWN"
    rig.mt.order_send.assert_called_once()


@pytest.mark.parametrize("mode", ["LIVE", "PAPER", ""])
def test_local_mode_is_explicit(monkeypatch, rig: Rig, mode: str):
    monkeypatch.setenv("TRADING_MODE", mode)
    with pytest.raises(PermissionError):
        rig.call()
    rig.mt.order_send.assert_not_called()


def test_missing_read_only_flag_denied(monkeypatch, rig: Rig):
    monkeypatch.delenv("MT5_READ_ONLY")
    with pytest.raises(PermissionError):
        rig.call()
    rig.mt.order_send.assert_not_called()


@pytest.mark.parametrize(
    "change",
    [
        {"price": 100.02},
        {"volume": 0.05},
        {"commission": -0.5},
        {"position_id": 51},
        {"order": 41},
        {"magic": 1},
        {"time_msc": NOW + 1},
        {"type": 1},
        {"swap": -0.1},
    ],
)
def test_same_ticket_different_evidence_blocks_after_restart(rig: Rig, change):
    assert rig.call()["protected"]
    rig.restart()
    changed = NS(**{**vars(rig.deal), **change})
    rig.mt.history_deals_get.side_effect = lambda *args, **kwargs: (
        (changed,) if kwargs else (rig.deal,)
    )
    result = rig.call("reconcile")
    assert result["state"] == "UNKNOWN"
    assert "protected" not in result and "observedSL" not in result
    assert not rig.executor.journal.enabled()
    rig.mt.order_send.assert_called_once()


def test_consistent_rewrite_of_observed_history_is_not_accepted(rig: Rig):
    assert rig.call()["state"] == "FILLED"
    rig.deal.fee = -1
    assert rig.call("reconcile")["state"] == "UNKNOWN"
    rig.mt.order_send.assert_called_once()


def test_exit_must_appear_in_both_sources_and_drop_old_protection(rig: Rig):
    assert rig.call()["protected"]
    exit_deal = NS(
        **{
            **vars(rig.deal),
            "ticket": 61,
            "order": 41,
            "entry": 1,
            "type": 1,
            "profit": 12,
            "swap": -0.25,
            "fee": -0.05,
        }
    )
    rig.mt.positions_get.return_value = ()
    rig.mt.history_deals_get.side_effect = lambda *args, **kwargs: (
        (rig.deal, exit_deal) if kwargs else (rig.deal,)
    )
    result = rig.call("reconcile")
    assert result["state"] == "UNKNOWN" and "protected" not in result
    rig.mt.history_deals_get.side_effect = None
    rig.mt.history_deals_get.return_value = (exit_deal, rig.deal)
    result = rig.call("reconcile")
    assert result["state"] == "CLOSED" and result["realizedNet"] == "11.20"
    assert "protected" not in result and "positionTicket" not in result
    rig.mt.order_send.assert_called_once()


@pytest.mark.parametrize(
    "change",
    [
        {"retcode": 10019.5},
        {"retcode": "10019"},
        {"order": False},
        {"deal": 0.1},
        {"volume": 0.01},
        {"price": 100.01},
    ],
)
def test_ambiguous_rejection_keeps_lock(rig: Rig, change):
    reply = dict(order=0, deal=0, volume=0, price=0, retcode=10019)
    rig.mt.order_send.side_effect = lambda req: NS(**{**reply, **change})
    assert rig.call()["state"] == "UNKNOWN"
    rig.restart()
    assert rig.call()["state"] == "UNKNOWN"
    assert not rig.executor.journal.enabled()
    rig.mt.order_send.assert_called_once()


@pytest.mark.parametrize(
    "change",
    [
        {"state": 5},
        {"state": 2},
        {"volume_current": 0.04},
        {"state": True},
        {"time_setup_msc": NOW + 1},
        {"ticket": 40.0},
    ],
)
def test_invalid_order_history_blocks_confirmation(rig: Rig, change):
    assert rig.call()["state"] == "FILLED"
    rig.restart()
    vars(rig.order).update(change)
    result = rig.call("reconcile")
    assert result["state"] in ("UNKNOWN", "CONFLICT")
    assert "protected" not in result
    assert not rig.executor.journal.enabled()
    rig.mt.order_send.assert_called_once()


def test_partial_exit_requires_proof_of_cancelled_remainder(rig: Rig):
    rig.mt.order_send.side_effect = lambda req: rig.fill(req, 0.04)
    assert rig.call()["state"] == "PARTIAL"
    exit_deal = NS(
        **{**vars(rig.deal), "ticket": 61, "order": 41, "entry": 1, "type": 1}
    )
    rig.mt.history_deals_get.return_value = (rig.deal, exit_deal)
    rig.mt.positions_get.return_value = ()
    rig.order.state = rig.mt.ORDER_STATE_PARTIAL
    assert rig.call("reconcile")["state"] in ("UNKNOWN", "CONFLICT")
    rig.order.state = rig.mt.ORDER_STATE_CANCELED
    assert rig.call("reconcile")["state"] == "CLOSED"
    assert not rig.executor.journal.enabled()
    rig.mt.order_send.assert_called_once()


def test_superseded_writer_cannot_replace_newer_evidence(rig: Rig):
    old = rig.executor
    initial = rig.call()
    newer = DemoExecutor(rig.reader, rig.policy, rig.path, KEY)
    try:
        rig.pos.sl = 0
        latest = newer.handle(*rig.signed("reconcile"))
        assert latest["state"] == "UNPROTECTED"
        with pytest.raises(PermissionError):
            old.journal.record(rig.i, initial, NOW)
        assert newer.journal.lookup(rig.i) == latest
        assert not newer.journal.enabled()
        rig.mt.order_send.assert_called_once()
    finally:
        newer.journal.db.close()


@pytest.mark.parametrize(
    "name,value", [("volume", 0.2), ("volume", 0.01), ("price", 100.04), ("price", 0)]
)
def test_reply_must_agree_with_single_deal(rig: Rig, name, value):
    def inconsistent(req):
        reply = rig.fill(req)
        setattr(reply, name, value)
        return reply

    rig.mt.order_send.side_effect = inconsistent
    assert rig.call()["state"] == "CONFLICT"
    rig.restart()
    assert rig.call("reconcile")["state"] == "CONFLICT"
    assert not rig.executor.journal.enabled()
    rig.mt.order_send.assert_called_once()


@pytest.mark.parametrize("step", [1, 2, 3])
def test_slow_calculation_expires_quote_before_send(rig: Rig, step):
    def delayed(*args):
        if rig.mt.order_calc_margin.call_count == step:
            rig.now += 1001
        return 100

    rig.mt.order_calc_margin.side_effect = delayed
    if step == 3:
        assert rig.call()["stage"] == "GUARD"
    else:
        with pytest.raises(PermissionError):
            rig.call()
    if step == 1:
        rig.mt.order_check.assert_not_called()
    rig.mt.order_send.assert_not_called()
    assert not rig.executor.journal.enabled()


@pytest.mark.parametrize(
    "field,value", [("tradeapi_disabled", None), ("trade_allowed", 1)]
)
def test_non_boolean_terminal_permissions_fail_closed(rig: Rig, field, value):
    setattr(rig.mt.terminal_info.return_value, field, value)
    with pytest.raises(PermissionError):
        rig.call()
    rig.mt.order_send.assert_not_called()


def test_active_partial_remainder_stays_locked(rig: Rig):
    def partial(req):
        reply = rig.fill(req, 0.04)
        rig.order.state = rig.mt.ORDER_STATE_PARTIAL
        rig.mt.history_orders_get.return_value = ()
        rig.mt.orders_get.return_value = (rig.order,)
        return reply

    rig.mt.order_send.side_effect = partial
    result = rig.call()
    assert result["state"] == "PARTIAL" and result["remainderPending"]
    rig.order.volume_current = 0.01
    assert rig.call("reconcile")["state"] == "CONFLICT"
    assert not rig.executor.journal.enabled()
    rig.mt.order_send.assert_called_once()


@pytest.mark.parametrize("fault", ["position", "permissions", "margin", "lease"])
def test_final_estimate_rechecks_terminal_before_dispatch(rig: Rig, fault):
    def change(*args):
        if rig.mt.order_calc_margin.call_count == 3:
            if fault == "position":
                rig.mt.positions_get.return_value = (NS(ticket=123),)
            elif fault == "permissions":
                rig.mt.terminal_info.return_value.tradeapi_disabled = True
            elif fault == "margin":
                rig.mt.account_info.return_value = NS(
                    **{**vars(rig.account), "margin_free": 9000}
                )
            else:
                rig.executor.until = 0
        return 100

    rig.mt.order_calc_margin.side_effect = change
    assert rig.call()["stage"] == "GUARD"
    assert not rig.executor.journal.enabled()
    rig.mt.order_send.assert_not_called()


@pytest.mark.parametrize("rig", ["XAUUSDm", "XAUUSD.demo"], indirect=True)
def test_mutual_tls_preflight(rig: Rig):
    import http.client
    import secrets
    import socket
    import ssl
    import tempfile
    import threading
    import time
    from app.local_check import provision
    from app.preflight_transport import preflight, preflight_server

    token = secrets.token_hex(32)
    raw, signature, _ = rig.signed("preflight")
    with (
        tempfile.TemporaryDirectory() as directory,
        tempfile.TemporaryDirectory() as unrelated,
    ):
        root, other = Path(directory), Path(unrelated)
        provision(root)
        provision(other)
        server = preflight_server(rig.executor, token, root)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
            worker = threading.Thread(
                target=server.run, kwargs={"sockets": [sock]}, daemon=True
            )
            worker.start()
            try:
                deadline = time.monotonic() + 5
                while not server.started:
                    assert worker.is_alive() and time.monotonic() < deadline
                    time.sleep(0.02)

                def post(cert: Path | None, action: str) -> int:
                    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
                    context.load_verify_locations(root / "ca.pem")
                    if cert:
                        context.load_cert_chain(
                            cert / "client.pem", cert / "client.key"
                        )
                    client = http.client.HTTPSConnection(
                        "127.0.0.1", port, context=context, timeout=3
                    )
                    try:
                        body, sig, _ = rig.signed(action)
                        client.request(
                            "POST",
                            "/internal/v1/" + action,
                            body,
                            {
                                "Authorization": "Bearer " + token,
                                "Content-Type": "application/json",
                                "X-Executor-Signature": sig,
                            },
                        )
                        return client.getresponse().status
                    finally:
                        client.close()

                for cert in (None, other):
                    with pytest.raises(
                        (ssl.SSLError, ConnectionError, http.client.RemoteDisconnected)
                    ):
                        post(cert, "preflight")
                with pytest.raises(ssl.SSLCertVerificationError):
                    preflight(other, port, token, raw, signature)
                for action in ("execute", "reconcile"):
                    assert post(root, action) == 401
                for bearer, proof in (("wrong", signature), (token, "0" * 64)):
                    with pytest.raises(PermissionError):
                        preflight(root, port, bearer, raw, proof)
                rig.mt.order_check.assert_not_called()
                result = preflight(root, port, token, raw, signature)
                assert result.state == "CHECKED"
                with pytest.raises(PermissionError):
                    preflight(root, port, token, raw, signature)
                rig.mt.order_check.assert_called_once()
                rig.mt.order_send.assert_not_called()
            finally:
                server.should_exit = True
                worker.join(7)
                assert not worker.is_alive()
