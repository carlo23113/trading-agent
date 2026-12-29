"""Synthetic only. No native terminal initialization or broker requests."""

import sys
from unittest.mock import Mock

import pytest

from app import local_check


@pytest.mark.parametrize(
    "body,reason",
    [
        (b'{"details":["QUOTE_STALE"]}', "QUOTE_STALE"),
        (b'{"details":["private-server"]}', "EVIDENCE_UNAVAILABLE"),
        (b'{"details":["QUOTE_STALE","private-server"]}', "EVIDENCE_UNAVAILABLE"),
        (b"private-server", "EVIDENCE_UNAVAILABLE"),
    ],
)
def test_only_public_failure_codes(body, reason):
    with pytest.raises(local_check.DiagnosticError) as error:
        local_check.decode_report(503, body)
    assert str(error.value) == reason


def test_project_identity_isolated(tmp_path, monkeypatch):
    root = tmp_path / ".env"
    profile = tmp_path / "private" / ".env"
    monkeypatch.setattr(
        local_check, "prompt_identity", Mock(side_effect=AssertionError)
    )
    root.write_text(
        "DATABASE_URL=synthetic\nMT5_EXPECTED_DEMO_ACCOUNT=123\nMT5_EXPECTED_DEMO_SERVER=Test Demo\n"
    )
    assert local_check.demo_identity(root, profile) == ("123", "Test Demo")
    local_check.save_identity(profile, "456", "Other")
    with pytest.raises(ValueError):
        local_check.demo_identity(root, profile)
    root.write_text("MT5_EXPECTED_DEMO_ACCOUNT=\nMT5_EXPECTED_DEMO_SERVER=\n")
    assert local_check.demo_identity(root, profile) == ("456", "Other")


@pytest.mark.parametrize(
    "extra",
    [
        "",
        "MT5_EXPECTED_DEMO_SERVER=",
        "MT5_EXPECTED_DEMO_ACCOUNT=456",
        "MT5_PASSWORD=x",
        "export MT5_SYMBOL=GOLD",
        'MT5_EXPECTED_DEMO_SERVER="test"',
    ],
)
def test_project_identity_rejects_ambiguous_fields(tmp_path, extra):
    root = tmp_path / ".env"
    root.write_text("MT5_EXPECTED_DEMO_ACCOUNT=123\n" + extra)
    with pytest.raises(ValueError):
        local_check.demo_identity(root, tmp_path / "private")


def test_offline_loopback(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["local_check", "--offline"])
    terminal = Mock(side_effect=AssertionError)
    monkeypatch.setattr(local_check, "connected_reader", terminal)
    assert local_check.main() == 0
    terminal.assert_not_called()
    assert "SYNTHETIC" in capsys.readouterr().out


@pytest.mark.parametrize(
    "args",
    [[], ["--demo"], ["--monitor"], ["--save-identity"], ["--demo", "--offline"]],
)
def test_no_unattended_demo(monkeypatch, args):
    monkeypatch.setenv("CI", "1")
    monkeypatch.setattr(sys, "argv", ["local_check", *args])
    monkeypatch.setattr(local_check, "provision", Mock(side_effect=AssertionError))
    assert local_check.main() == 2


@pytest.mark.parametrize(
    "fault",
    [
        "none",
        "mode",
        "write",
        "missing",
        "extra",
        "number",
        "conflict",
        "invalid",
        "absent",
        "unchecked",
    ],
)
def test_sanitized_flags(fault):
    flags = dict(
        usdHedging=True,
        flat=False,
        marketExecution=True,
        fillOrKill=True,
        attachedProtection=True,
        fullSymbolMode=True,
        automatedTradingOff=True,
        externalPythonTradingOff=True,
    )
    report = dict(
        mode="DEMO",
        executionEnabled=False,
        readOnly=True,
        checks=flags,
        login=123,
        pythonRestriction="SET",
    )
    if fault == "unchecked":
        flags.update(flat=True, externalPythonTradingOff=False)
        report["pythonRestriction"] = "NOT_SET"
        result = local_check.sanitized(report)
        assert result["pythonRestriction"] == "NOT_SET"
        assert not all(result["checks"].values())
        assert result["executionEnabled"] is False
        return
    if fault == "conflict":
        report["pythonRestriction"] = "UNKNOWN"
    if fault == "invalid":
        report["pythonRestriction"] = "private"
        flags["externalPythonTradingOff"] = False
    if fault == "absent":
        del report["pythonRestriction"]
    if fault == "none":
        result = local_check.sanitized(report)
        assert "login" not in result
        assert result["checks"]["flat"] is False
        return
    if fault == "mode":
        report["mode"] = "REAL"
    if fault == "write":
        report["executionEnabled"] = True
    if fault == "missing":
        del flags["flat"]
    if fault == "extra":
        flags["login"] = True
    if fault == "number":
        flags["flat"] = 1
    with pytest.raises(ValueError):
        local_check.sanitized(report)


def test_saved_identity_is_private_and_never_overwritten(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    monkeypatch.setattr(
        local_check, "prompt_identity", Mock(side_effect=AssertionError)
    )
    path = local_check.identity_file()
    local_check.save_identity(path, "123456", "Synthetic-Demo 1")
    assert local_check.read_identity(path) == ("123456", "Synthetic-Demo 1")
    with pytest.raises(FileExistsError):
        local_check.save_identity(path, "999", "Other")
    assert local_check.read_identity(path) == ("123456", "Synthetic-Demo 1")
    assert not capsys.readouterr().out


def test_no_file_keeps_manual_prompt(tmp_path, monkeypatch):
    monkeypatch.setattr(local_check, "prompt_identity", lambda: ("123", "Synthetic"))
    assert local_check.read_identity(tmp_path / ".env") == ("123", "Synthetic")
    assert not (tmp_path / ".env").exists()


@pytest.mark.parametrize(
    "extra",
    ["MT5_PASSWORD=x", "TRADING_MODE=LIVE", "MT5_EXPECTED_DEMO_ACCOUNT=456", "OTHER"],
)
def test_identity_rejects_extra_fields(tmp_path, extra):
    path = tmp_path / ".env"
    path.write_text(
        "MT5_EXPECTED_DEMO_ACCOUNT=123\nMT5_EXPECTED_DEMO_SERVER=Synthetic\n" + extra
    )
    with pytest.raises(ValueError):
        local_check.read_identity(path)


@pytest.mark.parametrize(
    "login,server",
    [
        ("0", "demo"),
        ("1e3", "demo"),
        ("123", ""),
        ("123", "demo\nMT5_PASSWORD=x"),
        ("123", " demo"),
    ],
)
def test_invalid_identity_does_not_write(tmp_path, login, server):
    path = tmp_path / "profile" / ".env"
    with pytest.raises(ValueError):
        local_check.save_identity(path, login, server)
    assert not path.exists()
