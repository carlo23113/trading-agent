from datetime import UTC, datetime
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.models import WIDTH, digest


def stamp(t):
    return datetime.fromtimestamp(t, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def sample():
    now = 1798459501
    series = {}
    for tf, w in WIDTH.items():
        end = now // w * w
        series[tf] = [
            dict(
                timeframe=tf,
                openAt=stamp(end - w * i),
                closeAt=stamp(end - w * (i - 1)),
                availableAt=stamp(now),
                open=str(100 - i),
                close=str(101 - i),
                high=str(102 - i),
                low=str(99 - i),
                tickVolume=20,
            )
            for i in range(48, 0, -1)
        ]
    return dict(
        mode="DEMO",
        source="DEMO_BROKER",
        offset=0,
        asOf=stamp(now),
        series=series,
        spec=dict(
            contextVersion=2,
            brokerSymbol="XAUUSDm",
            tickSize="0.001",
            basis="DISPLAY_PRECISION",
        ),
    )


def post(monkeypatch, body, token="a" * 64):
    monkeypatch.setenv("ANALYSIS_READ_TOKEN", "a" * 64)
    return TestClient(app).post(
        "/internal/v1/demo-research",
        json=dict(**body, snapshotId=digest(body)),
        headers={"Authorization": "Bearer " + token},
    )


def test_review(monkeypatch):
    body = sample()
    del body["series"]["H4"][3]
    result = post(monkeypatch, body).json()
    assert result["gaps"] == 1
    assert result["review"]["action"] == "WAIT"
    assert result["review"]["h1"] == result["review"]["h4"] == "UP"
    assert result["analysis"]["entryEligible"] is False
    assert len(result["analysis"]["evidence"]) >= 8
    assert post(monkeypatch, body, "wrong").status_code == 401


@pytest.mark.parametrize("error", ["paper", "future", "stale", "extra", "overlap"])
def test_invalid_demo(monkeypatch, error):
    body = sample()
    bars = body["series"]["M5"]
    if error == "paper":
        body["source"] = "SIMULATED"
    if error == "future":
        bars[-1]["availableAt"] = "2030-01-01T00:00:00Z"
    if error == "stale":
        bars.pop()
    if error == "extra":
        body["account"] = 1
    if error == "overlap":
        bars[-2] = bars[-1]
    assert post(monkeypatch, body).status_code == 422


def test_local_regime():
    from decimal import Decimal as D
    from app.demo_context import classify

    history = (D("1"), D("3")) * 12
    a = classify(history + (D("1"),))
    b = classify(history + (D("100"),))
    assert a.centers == b.centers == ("1.00000000", "3.00000000")
    assert a.state == "LOWER" and b.state == "HIGHER"
    assert classify(history).state == "UNAVAILABLE"
    assert classify((D("1"),) * 48).state == "UNAVAILABLE"


def test_schedule_cutoff_and_dst():
    from app.demo_context import schedule, release

    assert schedule("2026-12-28T12:24:15Z") is None
    vintage = schedule("2026-12-28T12:24:16Z")
    assert vintage and vintage.coverage == "PARTIAL"
    assert vintage.events[2].scheduledAt == "2027-01-13T13:30:00Z"
    assert vintage.events[2].end == "2027-01-13T14:00:00Z"
    assert (
        release("CPI", "2026-06", "2026-07-01 08:30").scheduledAt
        == "2026-07-01T12:30:00Z"
    )
