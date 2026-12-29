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
REFERENCE = "WINDOWS_REVIEW_FILE="


def windows_key(path: Path) -> str:
    if path.name != ".env" or path.resolve(strict=True) != path:
        raise ValueError("Invalid Windows review path")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        meta = os.fstat(fd)
        if (
            not stat.S_ISREG(meta.st_mode)
            or meta.st_uid != os.getuid()
            or meta.st_nlink != 1
            or meta.st_size > 65536
        ):
            raise ValueError("Unsafe Windows review file")
        raw = stream.read(65537)
    if len(raw) != meta.st_size:
        raise ValueError("Incomplete Windows review file")
    entries = [
        line
        for line in raw.decode("utf-8-sig").splitlines()
        if re.match(r"^\s*(?:export\s+)?OPENAI_API_KEY\b", line, re.I)
    ]
    if len(entries) != 1 or not entries[0].startswith("OPENAI_API_KEY="):
        raise ValueError("Expected exactly one review key")
    key = entries[0][15:]
    if not PATTERN.fullmatch(key):
        raise ValueError("Invalid review key")
    return key


def saved_key() -> str:
    try:
        fd = os.open(FILE, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return ""
    with os.fdopen(fd, "r", encoding="utf-8") as f:
        meta = os.fstat(fd)
        if (
            not stat.S_ISREG(meta.st_mode)
            or meta.st_uid != os.getuid()
            or meta.st_mode & 0o077
            or meta.st_nlink != 1
            or meta.st_size > 600
        ):
            raise ValueError("Unsafe key file")
        raw = f.read(601).strip()
        if raw.startswith(REFERENCE):
            path = Path(raw[len(REFERENCE) :])
            if not path.is_relative_to("/mnt/c/Users") or ".." in path.parts:
                raise ValueError("Invalid Windows profile")
            return windows_key(path)
        if not raw.startswith("OPENAI_API_KEY=") or not PATTERN.fullmatch(raw[15:]):
            raise ValueError("Invalid key file")
        return raw[15:]


def save(key: str) -> None:
    if not PATTERN.fullmatch(key):
        raise ValueError("Invalid key")
    if saved_key():
        if FILE.read_text(encoding="utf-8").startswith(REFERENCE):
            raise SystemExit("Update OPENAI_API_KEY in the Windows checkout's .env.")
        if input("Replace the saved key? Type YES: ") != "YES":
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
