"""Opt-in foreground monitor. Only this process receives the API key."""

import asyncio
import getpass
import os
from pathlib import Path
import subprocess
import sys
import warnings
from time import time

from .demo_key import saved_key
from .demo import DemoSnapshot, research
from .demo_summary import DemoSummary
from .llm.provider import MODEL, configured
from .models import moment


def main() -> int:
    if not sys.stdin.isatty() or os.getenv("CI") or os.getenv("FIXTURE_E2E"):
        print("Interactive local terminal required.")
        return 1
    if (
        input(
            "Authorize recurring paid demo highlights up to an estimated $0.50 per Manila day until Ctrl+C? Type YES: "
        )
        != "YES"
    ):
        print("Cancelled. No request sent.")
        return 0
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        key = (
            os.environ.pop("OPENAI_API_KEY", "")
            or saved_key()
            or getpass.getpass("OpenAI API key (hidden): ")
        )
    if not key.strip():
        return 1
    env = dict(os.environ)
    os.environ.update(
        LLM_PROVIDER="OPENAI",
        LLM_MODEL=MODEL,
        LLM_ALLOW_PAID="true",
        DEMO_OPENAI_REVIEW="once",
        OPENAI_API_KEY=key.strip(),
    )
    provider = configured()
    del os.environ["OPENAI_API_KEY"]
    with subprocess.Popen(
        ["node", "--import", "tsx", "scripts/auto-review.ts"],
        cwd=Path(__file__).resolve().parents[3],
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as worker:
        assert worker.stdout and worker.stdin
        try:
            print("READY", file=worker.stdin, flush=True)
            print("Monitoring fresh M5 closes. Trading disabled. Ctrl+C stops reviews.")
            for line in worker.stdout:
                s = DemoSnapshot.model_validate_json(line)
                age = time() - moment(s.series.M5[-1].closeAt).timestamp()
                if not 0 <= age < 60:
                    return 1
                runner = DemoSummary(provider, interactive=True)
                result = asyncio.run(runner.run(research(s)))
                print(result.model_dump_json(), file=worker.stdin, flush=True)
                if runner.diagnostic:
                    print(runner.diagnostic)
                if result.highlight:
                    print(s.asOf, result.highlight.focus, "· WAIT")
            return worker.wait()
        finally:
            if worker.poll() is None:
                worker.terminate()


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("Stopped.")
    except Exception:
        print("Review monitor stopped safely. Check the local environment.")
        raise SystemExit(1) from None
