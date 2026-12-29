import pytest
from app import demo_key


def test_windows_review_only_reads_key(tmp_path, monkeypatch):
    path = tmp_path / ".env"
    path.write_bytes(
        b"MT5_EXPECTED_DEMO_ACCOUNT=123\r\nOPENAI_API_KEY=sk-synthetic-test-only\r\n"
    )
    assert demo_key.windows_key(path) == "sk-synthetic-test-only"
    pointer = tmp_path / "private"
    pointer.write_text("WINDOWS_REVIEW_FILE=/mnt/c/Users/Test User/project/.env\n")
    pointer.chmod(0o600)
    monkeypatch.setattr(demo_key, "FILE", pointer)
    monkeypatch.setattr(demo_key, "windows_key", lambda p: p.name)
    assert demo_key.saved_key() == ".env"
    with pytest.raises(SystemExit):
        demo_key.save("sk-synthetic-test-only")


@pytest.mark.parametrize(
    "payload",
    [
        "",
        "OPENAI_API_KEY=bad",
        "OPENAI_API_KEY=sk-synthetic-test-only\nexport OPENAI_API_KEY=bad",
    ],
)
def test_invalid_windows_review_file(tmp_path, payload):
    path = tmp_path / ".env"
    path.write_text(payload)
    with pytest.raises(ValueError):
        demo_key.windows_key(path)


def test_private_saved_key(tmp_path, monkeypatch):
    path = tmp_path / ".env"
    monkeypatch.setattr(demo_key, "FILE", path)
    assert not demo_key.saved_key()
    demo_key.save("sk-synthetic-test-only")
    assert path.stat().st_mode & 0o777 == 0o600
    assert demo_key.saved_key() == "sk-synthetic-test-only"
    monkeypatch.setattr("builtins.input", lambda _: "no")
    demo_key.save("sk-another-test-only")
    assert demo_key.saved_key() == "sk-synthetic-test-only"
    path.chmod(0o644)
    with pytest.raises(ValueError):
        demo_key.saved_key()


def test_reject_mixed_secrets_and_links(tmp_path, monkeypatch):
    path = tmp_path / ".env"
    monkeypatch.setattr(demo_key, "FILE", path)
    with pytest.raises(ValueError):
        demo_key.save("sk-synthetic-test-only\nOTHER=1")
    path.symlink_to(tmp_path / "unknown")
    with pytest.raises(OSError):
        demo_key.saved_key()
