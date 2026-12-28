"""Read one immutable PAPER input from stdin for offline research."""

import sys

from .models import MarketSnapshot
from .strategies import analyze


def replay(raw: bytes) -> str:
    return analyze(MarketSnapshot.model_validate_json(raw)).model_dump_json()


if __name__ == "__main__":
    print(replay(sys.stdin.buffer.read(262145)))
