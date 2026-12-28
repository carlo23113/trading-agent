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
        spec=dict(brokerSymbol="XAUUSDm", tickSize="0.001", basis="DISPLAY_PRECISION"),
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
