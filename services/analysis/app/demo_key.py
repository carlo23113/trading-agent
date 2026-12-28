"""Private, single-variable dotenv for local demo analysis only."""

import getpass
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import warnings

FILE = Path(__file__).resolve().parents[1] / ".env"
PATTERN = re.compile(r"sk-[a-zA-Z0-9_-]{12,500}")


def saved_key() -> str:
    try:
        fd = os.open(FILE, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return ""
    with os.fdopen(fd, "r", encoding="ascii") as f:
        meta = os.fstat(fd)
        if (
            not stat.S_ISREG(meta.st_mode)
            or meta.st_uid != os.getuid()
            or meta.st_mode & 0o077
            or meta.st_size > 600
        ):
            raise ValueError("Unsafe key file")
        raw = f.read(601).strip()
        if not raw.startswith("OPENAI_API_KEY=") or not PATTERN.fullmatch(raw[15:]):
            raise ValueError("Invalid key file")
        return raw[15:]


def save(key: str) -> None:
    if not PATTERN.fullmatch(key):
        raise ValueError("Invalid key")
    if saved_key() and input("Replace the saved key? Type YES: ") != "YES":
        return
    with tempfile.NamedTemporaryFile(dir=FILE.parent, delete=False, mode="w") as temp:
        temp.write("OPENAI_API_KEY=" + key + "\n")
    os.replace(temp.name, FILE)
    print(
        "Saved private analysis key. Automatic reviews remain under dashboard control."
    )


if __name__ == "__main__":
    if not sys.stdin.isatty():
        raise SystemExit("Use a local interactive terminal.")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            save(getpass.getpass("OpenAI API key (hidden): ").strip())
    except (OSError, ValueError, getpass.GetPassWarning, EOFError):
        raise SystemExit(
            "Could not save. Check the key and services/analysis/.env permissions."
        ) from None
