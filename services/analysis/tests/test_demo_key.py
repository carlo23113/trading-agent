import pytest
from app import demo_key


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
