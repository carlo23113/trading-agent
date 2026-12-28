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


@pytest.mark.parametrize(
    "choice", ["TREND_ALIGNMENT", "TREND_CONFLICT", "refusal", "wrong_id"]
)
def test_bounded_highlight(monkeypatch, choice):
    import asyncio
    import httpx
    import json
    from app.demo_summary import DemoSummary
    from app.demo import Research
    from app.llm.provider import Responses

    body = sample()
    for i, b in enumerate(body["series"]["M5"]):
        if i % 2:
            b["high"] = str(int(b["high"]) + 3)
    report = Research.model_validate_json(
        json.dumps(
            {k: v for k, v in post(monkeypatch, body).json().items() if k != "summary"}
        )
    )
    calls = []

    def respond(request):
        payload = json.loads(request.content)
        calls.append(payload)
        assert payload["store"] is False and len(payload["tools"]) == 1
        assert "brokerSymbol" not in payload["input"]
        return httpx.Response(
            200,
            json=dict(
                status="completed",
                usage=dict(input_tokens=100, output_tokens=32),
                output=[
                    dict(
                        type="refusal" if choice == "refusal" else "function_call",
                        name="highlight_fact",
                        arguments=json.dumps(
                            dict(
                                snapshotId="0" * 64
                                if choice == "wrong_id"
                                else report.analysis.snapshotId,
                                focus="TREND_ALIGNMENT"
                                if choice == "wrong_id"
                                else choice,
                            )
                        ),
                    )
                ],
            ),
        )

    provider = Responses("test", httpx.MockTransport(respond))
    monkeypatch.setenv("DEMO_OPENAI_REVIEW", "off")
    assert asyncio.run(DemoSummary(provider).run(report)).status == "DISABLED"
    monkeypatch.setenv("DEMO_OPENAI_REVIEW", "once")
    runner = DemoSummary(provider)
    result = asyncio.run(runner.run(report))
    assert result.status == ("COMPLETED" if choice == "TREND_ALIGNMENT" else "FAILED")
    assert asyncio.run(runner.run(report)).status == "LIMIT"
    assert len(calls) == 1


def test_review_once_cancel(monkeypatch):
    from app import review_once

    monkeypatch.delenv("CI", raising=False)
    monkeypatch.delenv("FIXTURE_E2E", raising=False)
    monkeypatch.setattr(review_once.sys.stdin, "isatty", lambda: True)
    monkeypatch.setattr(review_once, "snapshot", lambda: None)
    monkeypatch.setattr("builtins.input", lambda _: "no")
    monkeypatch.setattr(
        review_once.getpass,
        "getpass",
        lambda _: pytest.fail("Unexpected credential prompt"),
    )
    assert review_once.main() == 0


def test_review_once_blocks_ci(monkeypatch):
    from app import review_once

    monkeypatch.setenv("CI", "true")
    monkeypatch.setattr(review_once.sys.stdin, "isatty", lambda: True)
    monkeypatch.setattr(
        review_once, "snapshot", lambda: pytest.fail("Unexpected export read")
    )
    assert review_once.main() == 1


@pytest.mark.parametrize("status", [401, 403, 429, 500, 0])
def test_review_diagnostic(monkeypatch, status):
    import asyncio
    import httpx
    import json
    from app.demo_summary import DemoSummary
    from app.demo import Research
    from app.llm.provider import Responses

    body = sample()
    for b in body["series"]["M5"][::2]:
        b["high"] = str(int(b["high"]) + 3)
    data = post(monkeypatch, body).json()
    data.pop("summary")
    report = Research.model_validate_json(json.dumps(data))

    def respond(request):
        if not status:
            raise httpx.ReadTimeout("private-data")
        if status == 429:
            return httpx.Response(
                status,
                json={
                    "error": {"code": "insufficient_quota", "message": "private-data"}
                },
            )
        return httpx.Response(status, text="private-data")

    monkeypatch.setenv("DEMO_OPENAI_REVIEW", "once")
    provider = Responses("private-data", httpx.MockTransport(respond))
    runner = DemoSummary(provider, interactive=True)
    assert runner.deadline == 10 and DemoSummary(provider).deadline == 1.5
    assert asyncio.run(runner.run(report)).status == "FAILED"
    assert (f"HTTP {status}" if status else "timed out") in runner.diagnostic
    if status == 429:
        assert "quota unavailable" in runner.diagnostic
    assert "private-data" not in runner.diagnostic
    assert asyncio.run(runner.run(report)).status == "LIMIT"


@pytest.mark.parametrize(
    "code,expected",
    [
        ("credit_balance_exhausted", "credit balance"),
        ("rate_limit_exceeded", "Wait before"),
        ("project_spend_limit_exceeded", "Project spending"),
        ("private-data", "Check API credits"),
    ],
)
def test_limit_hint(code, expected):
    import json
    from app.llm.provider import limit_hint

    hint = limit_hint(
        json.dumps({"error": {"code": code, "message": "private-data"}}).encode()
    )
    assert expected in hint
    assert "private-data" not in hint


def test_automatic_monitor_isolates_key_and_validates_output(monkeypatch):
    import io
    import httpx
    import json
    from app import auto_review
    from app.llm.provider import Responses

    body = sample()
    for bar in body["series"]["M5"][::2]:
        bar["high"] = str(int(bar["high"]) + 3)
    sid = digest(body)
    stream = io.StringIO(json.dumps(dict(**body, snapshotId=sid)) + "\n")
    reply = io.StringIO()
    calls = []

    def respond(request):
        calls.append(request)
        return httpx.Response(
            200,
            json=dict(
                status="completed",
                usage=dict(input_tokens=289, output_tokens=61),
                output=[
                    dict(
                        type="function_call",
                        name="highlight_fact",
                        arguments=json.dumps(
                            dict(snapshotId=sid, focus="TREND_ALIGNMENT")
                        ),
                    )
                ],
            ),
        )

    class Worker:
        stdin = reply
        stdout = stream

        def __init__(self, *args, **kwargs):
            assert "OPENAI_API_KEY" not in kwargs["env"]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def wait(self):
            return 0

        def poll(self):
            return 0

    monkeypatch.setattr(auto_review.sys.stdin, "isatty", lambda: True)
    monkeypatch.setattr(auto_review, "time", lambda: 1798459501)
    monkeypatch.setattr("builtins.input", lambda _: "YES")
    monkeypatch.setattr(auto_review.subprocess, "Popen", Worker)
    monkeypatch.setattr(
        auto_review,
        "configured",
        lambda: Responses("synthetic", httpx.MockTransport(respond)),
    )
    monkeypatch.setattr(auto_review.os, "environ", {"OPENAI_API_KEY": "synthetic"})
    assert auto_review.main() == 0
    assert len(calls) == 1
    ready, result = reply.getvalue().splitlines()
    assert ready == "READY" and json.loads(result)["highlight"]["snapshotId"] == sid
    assert "synthetic" not in reply.getvalue()
