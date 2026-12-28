import json

import pytest
from app.macro import Fixture, collect, utc


def test_zone() -> None:
    assert utc("2026-03-06 08:30:00", "America/New_York") == "2026-03-06T13:30:00Z"
    assert utc("2026-03-09 08:30:00", "America/New_York") == "2026-03-09T12:30:00Z"
    for local in ("2026-03-08 02:30:00", "2026-11-01 01:30:00"):
        with pytest.raises(ValueError):
            utc(local, "America/New_York")


@pytest.mark.parametrize(
    "stamp,actuals",
    [("13:30:02", []), ("13:30:03", ["0.4"]), ("14:05:02", ["0.4", "0.3"])],
)
def test_vintage(stamp: str, actuals: list[str]) -> None:
    f = Fixture()
    result = json.loads(json.dumps(collect(f, f, f, "2026-12-01T" + stamp + "Z")))
    assert [
        r["actual"] for r in result["versions"] if r["actual"] is not None
    ] == actuals
    if stamp < "14:05:00":
        assert not result["health"]


def test_committed_replay_matches_providers() -> None:
    from pathlib import Path

    fixture = Fixture()
    expected = json.loads(
        (
            Path(__file__).resolve().parents[3] / "packages/test-fixtures/calendar.json"
        ).read_text()
    )
    assert collect(fixture, fixture, fixture, expected["asOf"]) == expected
