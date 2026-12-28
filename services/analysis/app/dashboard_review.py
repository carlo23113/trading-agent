"""Single bounded review initiated by the authenticated dashboard monitor."""

import asyncio
import os
import sys
from time import time
from .demo_key import saved_key
from .demo import DemoSnapshot, research
from .demo_summary import DemoSummary
from .llm.provider import configured, MODEL
from .models import moment


def main() -> None:
    if (
        os.getenv("CI")
        or os.getenv("FIXTURE_E2E")
        or os.getenv("LLM_PROVIDER") != "MOCK"
    ):
        raise ValueError()
    key = saved_key()
    if not key:
        raise ValueError()
    if sys.argv[1:] == ["check"]:
        return
    s = DemoSnapshot.model_validate_json(sys.stdin.buffer.read(262145))
    if not 0 <= time() - moment(s.series.M5[-1].closeAt).timestamp() < 60:
        raise ValueError()
    os.environ.update(
        LLM_PROVIDER="OPENAI",
        LLM_MODEL=MODEL,
        LLM_ALLOW_PAID="true",
        DEMO_OPENAI_REVIEW="once",
        OPENAI_API_KEY=key,
    )
    runner = DemoSummary(configured(), interactive=True)
    del os.environ["OPENAI_API_KEY"]
    print(asyncio.run(runner.run(research(s))).model_dump_json())


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit(1) from None
