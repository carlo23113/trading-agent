import json
from datetime import timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator

from app.features import atr, ema, pivot, session
from app.main import app
from app.models import WIDTH, MarketSnapshot, Parameters, digest, moment
from app.replay import replay
from app.strategies import REGISTRY, analyze, propose


def sample(sign: int = 1) -> dict[str, Any]:
    when = "2026-12-01T14:05:02Z"
    now = moment(when)
    data: dict[str, Any] = {
        "mode": "PAPER",
        "source": "SIMULATED",
        "asOf": when,
        "spec": {
            "symbol": "XAUUSD",
            "brokerSymbol": "XAUUSD",
            "tickSize": "0.01",
            "version": "v1",
            "capturedAt": "2026-11-01T00:00:00Z",
        },
        "series": {},
    }
    for tf, width in WIDTH.items():
        end = now - timedelta(seconds=now.timestamp() % width)
        rows = []
        for i in range(25):
            close = end - timedelta(seconds=(24 - i) * width)
            stamp = close.strftime("%Y-%m-%dT%H:%M:%SZ")
            price = 10000 + sign * (i if tf in ("H1", "H4") else 0)
            o = price - (sign * 5 if tf == "M5" and i == 24 else 0)
            high = max(o, price) + 10
            low = min(o, price) - 10
            if tf == "M5" and i == 20:
                if sign == 1:
                    low -= 20
                else:
                    high += 20
            rows.append(
                dict(
                    timeframe=tf,
                    source="SIMULATED",
                    brokerSymbol="XAUUSD",
                    openAt=(close - timedelta(seconds=width)).strftime(
                        "%Y-%m-%dT%H:%M:%SZ"
                    ),
                    closeAt=stamp,
                    availableAt=stamp,
                    open=str(Decimal(o) / 100),
                    high=str(Decimal(high) / 100),
                    low=str(Decimal(low) / 100),
                    close=str(Decimal(price) / 100),
                    tickVolume=1,
                    spreadPoints=1,
                    revision=0,
                    closed=True,
                )
            )
        data["series"][tf] = rows
    data["snapshotId"] = digest(data)
    return data


def parse(data: dict[str, Any]) -> MarketSnapshot:
    return MarketSnapshot.model_validate_json(json.dumps(data))


@pytest.mark.parametrize("sign,side", [(1, "BUY"), (-1, "SELL")])
def test_mirror_replay(sign: int, side: str, monkeypatch: pytest.MonkeyPatch) -> None:
    raw = sample(sign)
    s = parse(raw)
    report = analyze(s)
    golden = json.loads(
        (
            Path(__file__).resolve().parents[3] / "packages/test-fixtures/strategy.json"
        ).read_text()
    )
    assert report.model_dump(mode="json") == golden[0 if sign == 1 else 1]
    assert report.reason == "SETUP" and not report.entryEligible
    (c,) = report.candidates
    assert c.side == side and c.expiresAt == "2026-12-01T14:06:00Z"
    assert c.evidenceIds == tuple(e.id for e in report.evidence)
    assert report.evidence[-1].availableAt == s.series.M5[22].availableAt
    assert report.evidence[-1].barId == s.series.M5[20].ref
    assert (c.entryMin, c.entryMax) == ("99.98", "100.02")
    assert (c.stopLoss, c.takeProfit) == (
        ("99.64", "100.78") if sign == 1 else ("100.36", "99.22")
    )
    schemas = json.loads(
        (
            Path(__file__).resolve().parents[3] / "packages/contracts/v1.schema.json"
        ).read_text()
    )
    Draft202012Validator(schemas["$defs"]["Candidate"]).validate(
        c.model_dump(mode="json")
    )
    monkeypatch.setenv("ANALYSIS_READ_TOKEN", "a" * 64)
    api = TestClient(app)
    result = api.post(
        "/internal/v1/analyze",
        json=raw,
        headers={"Authorization": "Bearer " + "a" * 64},
    )
    assert result.status_code == 200
    assert (
        result.json()
        == json.loads(replay(json.dumps(raw).encode()))
        == analyze(s).model_dump(mode="json")
    )


def test_disabled() -> None:
    s = parse(sample())
    assert propose("trend_pullback_v1", s, Parameters(enabled=False)) == ()
    for name in (*REGISTRY, "unknown"):
        if name != "trend_pullback_v1":
            assert not propose(name, s)


def test_boundaries() -> None:
    data = sample()
    s = parse(data)
    assert analyze(s, Parameters(emaBars=25)).reason == "WARMUP"
    assert analyze(s, Parameters(atrBars=25)).reason == "WARMUP"
    assert ema(s.series.H1, 20) == (Decimal("100.145"), Decimal("0.01"))
    assert atr(s.series.H1, 14) == Decimal("0.20")
    data["asOf"] = "2026-12-01T14:06:00Z"
    assert analyze(parse(data)).reason == "EXPIRED"
    assert session(moment("2026-03-09T12:00:00Z"), "New York")
    assert not session(moment("2026-03-02T12:00:00Z"), "New York")
    assert not session(moment("2026-03-08T12:00:00Z"), "Either")


def test_no_early_pivot_and_no_ties() -> None:
    data = sample()
    rows = parse(data).series.M5
    assert pivot(rows[:22], 2, 2, True) is None
    assert pivot(rows[:23], 2, 2, True) == (rows[20], 22)
    data["series"]["M5"][21]["low"] = "99.70"
    assert analyze(parse(data)).reason == "NO_SWING"


def test_break_is_close_only() -> None:
    data = sample()
    before = data["series"]["M5"][-2]
    before["low"] = "99.60"
    before["close"] = "99.69"
    assert analyze(parse(data)).reason == "SETUP"
    before["close"] = "99.68"
    assert analyze(parse(data)).reason == "SWING_BREAK"


@pytest.mark.parametrize(
    "case",
    [
        "future",
        "forming",
        "gap",
        "stale",
        "wrong_tf",
        "nan",
        "unavailable",
        "demo",
        "offset",
    ],
)
def test_reject_bad_history(case: str) -> None:
    data = sample()
    rows = data["series"]["M5"]
    if case == "future":
        data["asOf"] = "2026-12-01T14:04:59Z"
    if case == "forming":
        rows[-1]["closed"] = False
    if case == "gap":
        rows.pop(1)
    if case == "stale":
        rows.pop()
    if case == "wrong_tf":
        rows[0]["timeframe"] = "M15"
    if case == "nan":
        rows[-1]["close"] = "NaN"
    if case == "unavailable":
        rows[-1]["availableAt"] = "2026-12-01T14:05:03Z"
    if case == "demo":
        data["mode"] = "DEMO"
    if case == "offset":
        rows[0]["openAt"] = rows[0]["openAt"].replace("Z", "+00:00")
    with pytest.raises(ValueError):
        parse(data)


def test_private_boundary(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ANALYSIS_READ_TOKEN", "a" * 64)
    client = TestClient(app)
    path = "/internal/v1/analyze"
    assert client.post(path, json=sample()).status_code == 401
    client.headers.update({"Authorization": "Bearer " + "a" * 64})
    assert client.post(path, json={"injected": "order"}).status_code == 422
    assert client.post(path, json={"input": "a" * 262144}).status_code == 413


@pytest.mark.parametrize("sign", [1, -1])
def test_missed_setup_and_no_trigger(sign: int) -> None:
    raw = sample(sign)
    bar = raw["series"]["M5"][-1]
    bar["open"] = bar["close"]
    assert analyze(parse(raw)).reason == "NO_TRIGGER"
    raw = sample(sign)
    raw["series"]["M15"][-1].update(open="101", close="101", high="102", low="100.5")
    assert analyze(parse(raw)).reason == "NO_PULLBACK"


def test_immutable_input_and_prior_ema() -> None:
    raw = sample()
    initial = parse(raw)
    before = analyze(initial)
    with pytest.raises(ValueError):
        initial.series.M5[-1].close = "101"
    raw["series"]["M15"][-1]["close"] = "100.08"
    after = analyze(parse(raw))
    assert before.evidence[4] == after.evidence[4]
    assert before == analyze(initial)
