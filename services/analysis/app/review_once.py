"""Interactive demo-only review. Never changes the running service configuration."""

import asyncio
import getpass
import os
from pathlib import Path
import subprocess
import sys
from time import time
import warnings

from .demo_key import saved_key
from .demo import DemoSnapshot, research
from .demo_summary import DemoSummary
from .llm.provider import MODEL, configured
from .models import moment


def snapshot() -> DemoSnapshot:
    data = subprocess.check_output(
        ["node", "--import", "tsx", "scripts/demo-snapshot.ts"],
        cwd=Path(__file__).resolve().parents[3],
        timeout=5,
        stderr=subprocess.DEVNULL,
        env={k: v for k, v in os.environ.items() if k != "OPENAI_API_KEY"},
    )
    s = DemoSnapshot.model_validate_json(data)
    if not -1 <= time() - moment(s.asOf).timestamp() < 3:
        raise ValueError("Stale snapshot")
    return s


def main() -> int:
    if not sys.stdin.isatty() or os.getenv("CI") or os.getenv("FIXTURE_E2E"):
        print("Interactive local terminal required. No request sent.")
        return 1
    try:
        snapshot()
        if (
            input(
                "Send one paid OpenAI request with demo trend and range facts? Type YES to authorize: "
            )
            != "YES"
        ):
            print("Cancelled. No request sent.")
            return 0
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            key = (
                os.getenv("OPENAI_API_KEY")
                or saved_key()
                or getpass.getpass("OpenAI API key (hidden): ")
            )
        if not key.strip():
            print("No key supplied. No request sent.")
            return 1
        s = snapshot()
        report = research(s)
    except (
        ValueError,
        subprocess.SubprocessError,
        OSError,
        EOFError,
        getpass.GetPassWarning,
    ):
        print("Check the terminal and fresh MT5 demo feed. No request sent.")
        return 1
    os.environ.update(
        LLM_PROVIDER="OPENAI",
        LLM_MODEL=MODEL,
        LLM_ALLOW_PAID="true",
        DEMO_OPENAI_REVIEW="once",
        OPENAI_API_KEY=key.strip(),
    )
    runner = DemoSummary(configured(), interactive=True)
    del os.environ["OPENAI_API_KEY"]
    result = asyncio.run(runner.run(report))
    print("Demo observation", s.asOf, "· WAIT · Trading disabled")
    if result.highlight:
        print(
            "OpenAI highlight",
            result.highlight.focus,
            "· Token usage",
            result.inputTokens,
            result.outputTokens,
        )
        return 0
    if runner.diagnostic:
        print(runner.diagnostic)
    print("No supported highlight.", result.status, "No automatic retry.")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
