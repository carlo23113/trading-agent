"""Single-use loopback diagnostic. No terminal access without --demo and local input."""

import csv
import getpass
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import warnings
from typing import Any

import uvicorn
from fastapi import FastAPI

from .adapter import DemoReads, DiagnosticError, Identity, Reason
from .main import connected_reader, connected_terminal, create_app
from .windows_check import checks


def restrict_directory(root: Path, directory: bool = True) -> None:
    if sys.platform == "win32":
        system = Path(os.environ["SystemRoot"]) / "System32"
        sid = next(
            csv.reader(
                [
                    subprocess.check_output(
                        [system / "whoami.exe", "/user", "/fo", "csv", "/nh"], text=True
                    ).strip()
                ]
            )
        )[1]
        subprocess.run(
            [
                system / "icacls.exe",
                root,
                "/inheritance:r",
                "/grant:r",
                f"*{sid}:(OI)(CI)F" if directory else f"*{sid}:F",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )


def provision(root: Path) -> None:
    openssl = "openssl"
    if sys.platform == "win32":
        restrict_directory(root)
        openssl = r"C:\Program Files\Git\usr\bin\openssl.exe"

    def run(*args: str) -> None:
        subprocess.run(
            [openssl, *args], cwd=root, check=True, capture_output=True, timeout=10
        )

    key = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-noenc"]
    run(
        "req",
        "-x509",
        *key,
        "-days",
        "1",
        "-subj",
        "/CN=Local diagnostic",
        "-addext",
        "basicConstraints=critical,CA:TRUE",
        "-keyout",
        "ca.key",
        "-out",
        "ca.pem",
    )
    for role in ("server", "client"):
        run(
            "req",
            "-new",
            *key,
            "-subj",
            f"/CN={role}",
            "-keyout",
            f"{role}.key",
            "-out",
            "leaf.csr",
        )
        (root / "extensions").write_text(
            f"basicConstraints=critical,CA:FALSE\nextendedKeyUsage={role}Auth\n"
            + ("subjectAltName=IP:127.0.0.1\n" if role == "server" else ""),
            encoding="ascii",
        )
        run(
            "x509",
            "-req",
            "-in",
            "leaf.csr",
            "-CA",
            "ca.pem",
            "-CAkey",
            "ca.key",
            "-days",
            "1",
            "-extfile",
            "extensions",
            "-out",
            f"{role}.pem",
        )
    (root / "ca.key").unlink()


def probe(app: FastAPI, root: Path, token: str, demo: bool) -> dict[str, Any]:
    config = uvicorn.Config(
        app,
        host="127.0.0.1",
        port=0,
        access_log=False,
        proxy_headers=False,
        log_level="critical",
        ssl_cert_reqs=ssl.CERT_REQUIRED,
        ssl_ca_certs=str(root / "ca.pem"),
        ssl_certfile=str(root / "server.pem"),
        ssl_keyfile=str(root / "server.key"),
    )
    server = uvicorn.Server(config)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        worker = threading.Thread(
            target=server.run, kwargs={"sockets": [sock]}, daemon=True
        )
        worker.start()
        try:
            end = time.monotonic() + 5
            while not server.started:
                if not worker.is_alive() or time.monotonic() > end:
                    raise RuntimeError("Startup failed")
                time.sleep(0.02)
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            ctx.load_verify_locations(root / "ca.pem")

            def get(route: str, bearer: str) -> tuple[int, bytes]:
                client = http.client.HTTPSConnection(
                    "127.0.0.1", port, context=ctx, timeout=5
                )
                try:
                    client.request(
                        "GET",
                        "/internal/v1/" + route,
                        headers={"Authorization": "Bearer " + bearer},
                    )
                    response = client.getresponse()
                    return response.status, response.read(16384)
                finally:
                    client.close()

            try:
                get("health", "invalid")
            except (ssl.SSLError, ConnectionError, http.client.RemoteDisconnected):
                pass
            else:
                raise RuntimeError("Missing certificate accepted")
            ctx.load_cert_chain(root / "client.pem", root / "client.key")
            if get("health", "invalid")[0] != 401 or get("health", token)[0] != 200:
                raise RuntimeError("Authentication failed")
            if get("execute", token)[0] != 422:
                raise RuntimeError("Unexpected route")
            if not demo:
                return {
                    "source": "SYNTHETIC",
                    "mutualTLS": True,
                    "executionEnabled": False,
                }
            status, body = get("demo-check", token)
            return decode_report(status, body)
        finally:
            server.should_exit = True
            worker.join(8)
            if worker.is_alive():
                raise RuntimeError("Shutdown incomplete")


def decode_report(status: int, body: bytes) -> dict[str, Any]:
    if status == 200:
        return sanitized(json.loads(body))
    if status != 503:
        raise DiagnosticError(Reason.TRANSPORT)
    reason = Reason.READ
    try:
        match json.loads(body):
            case {"details": [str(code)]}:
                reason = Reason(code)
    except (ValueError, RecursionError):
        pass
    raise DiagnosticError(reason)


def sanitized(report: dict[str, Any]) -> dict[str, Any]:
    names = {
        "usdHedging",
        "flat",
        "marketExecution",
        "fillOrKill",
        "attachedProtection",
        "fullSymbolMode",
        "automatedTradingOff",
        "externalPythonTradingOff",
    }
    flags = report["checks"]
    restriction = report.get("pythonRestriction")
    if (
        report.get("mode") != "DEMO"
        or report.get("executionEnabled") is not False
        or report.get("readOnly") is not True
        or not isinstance(flags, dict)
        or set(flags) != names
        or any(type(v) is not bool for v in flags.values())
        or restriction not in ("SET", "NOT_SET", "UNKNOWN", "CHANGED")
        or flags["externalPythonTradingOff"] != (restriction == "SET")
    ):
        raise ValueError("Unexpected diagnostic")
    return {
        "source": "DEMO_BROKER",
        "symbol": "XAUUSDm",
        "mutualTLS": True,
        "executionEnabled": False,
        "checks": flags,
        "pythonRestriction": restriction,
    }


def identity_file() -> Path:
    base = Path(os.environ["LOCALAPPDATA"])
    if not base.is_absolute():
        raise ValueError("Invalid local profile")
    return base / "GoldDemoReader" / ".env"


def identity(login: str, server: str) -> tuple[str, str]:
    if (
        not re.fullmatch(r"[1-9][0-9]{0,18}", login)
        or int(login) > 2**63 - 1
        or not 1 <= len(server) <= 100
        or not server.isprintable()
        or server != server.strip()
        or "=" in server
    ):
        raise ValueError("Invalid demo identity")
    return login, server


def prompt_identity() -> tuple[str, str]:
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        return identity(
            getpass.getpass("Expected DEMO login number (hidden, never password): "),
            getpass.getpass("Expected DEMO server (hidden): "),
        )


def save_identity(path: Path, login: str, server: str) -> None:
    identity(login, server)
    if path.parent.is_symlink() or path.parent.is_junction():
        raise ValueError("Redirected profile")
    if not path.parent.exists():
        path.parent.mkdir(mode=0o700)
        restrict_directory(path.parent)
    with path.open("x", encoding="utf-8") as out:
        if sys.platform == "win32":
            restrict_directory(path, directory=False)
        out.write(
            f"MT5_EXPECTED_DEMO_ACCOUNT={login}\nMT5_EXPECTED_DEMO_SERVER={server}\n"
        )


def read_identity(path: Path) -> tuple[str, str]:
    if path.parent.is_symlink() or path.parent.is_junction() or path.is_symlink():
        raise ValueError("Redirected profile")
    try:
        meta = path.lstat()
    except FileNotFoundError:
        return prompt_identity()
    if not path.is_file() or meta.st_nlink != 1 or meta.st_size > 512:
        raise ValueError("Unsafe identity file")
    fields: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        key, sep, value = line.partition("=")
        if not sep or key in fields:
            raise ValueError("Invalid identity file")
        fields[key] = value
    if set(fields) != {"MT5_EXPECTED_DEMO_ACCOUNT", "MT5_EXPECTED_DEMO_SERVER"}:
        raise ValueError("Unexpected identity settings")
    return identity(
        fields["MT5_EXPECTED_DEMO_ACCOUNT"], fields["MT5_EXPECTED_DEMO_SERVER"]
    )


def demo_identity(root: Path, profile: Path) -> tuple[str, str]:
    """Read only the two pinned fields. Never import the application environment."""
    if root.is_symlink():
        raise ValueError("Redirected project configuration")
    try:
        meta = root.lstat()
    except FileNotFoundError:
        return read_identity(profile)
    if not root.is_file() or meta.st_nlink != 1 or meta.st_size > 65536:
        raise ValueError("Unsafe project configuration")
    keys = ("MT5_EXPECTED_DEMO_ACCOUNT", "MT5_EXPECTED_DEMO_SERVER")
    fields: dict[str, str] = {}
    for line in root.read_text(encoding="utf-8-sig").splitlines():
        if not re.match(r"^\s*(?:export\s+)?(?:MT5_|BRIDGE_)", line, re.I):
            continue
        key, sep, value = line.partition("=")
        if (
            key not in keys
            or key in fields
            or not sep
            or any(c in value for c in "'\"#$")
        ):
            raise ValueError("Invalid bridge settings")
        fields[key] = value
    if not fields or fields == dict.fromkeys(keys, ""):
        return read_identity(profile)
    selected = identity(*(fields.get(key, "") for key in keys))
    if profile.is_symlink() or (
        profile.exists() and read_identity(profile) != selected
    ):
        raise ValueError("Conflicting demo identities")
    return selected


def publish(reader: DemoReads, directory: Path) -> None:
    """Publish a bounded display snapshot without exposing the terminal API."""
    target: Path | None = None
    print("Read-only XAUUSDm demo monitor. Press Ctrl+C to stop.", flush=True)
    try:
        while True:
            try:
                row = reader.read("monitor")
                if not isinstance(row, dict):
                    raise DiagnosticError(Reason.READ)
                from .risk_check import risk_check

                try:
                    valuation = risk_check(reader, account_only=True)
                    if valuation["tickMs"] == row["tickMs"]:
                        row["valuation"] = dict(
                            tickMs=valuation["tickMs"],
                            quantity=valuation["quantity"],
                            buyLoss=valuation["estimates"]["BUY"]["priceLoss"],
                            sellLoss=valuation["estimates"]["SELL"]["priceLoss"],
                            buyMargin=valuation["estimates"]["BUY"]["margin"],
                            sellMargin=valuation["estimates"]["SELL"]["margin"],
                        )
                except (ValueError, ArithmeticError, PermissionError):
                    pass
                folder = row.pop("_folder")
                if not re.fullmatch("[A-F0-9]{32}", folder):
                    raise DiagnosticError(Reason.IDENTITY)
                path = directory / (folder + ".json")
                if target is not None and target != path:
                    raise DiagnosticError(Reason.IDENTITY)
                target = path
                with tempfile.NamedTemporaryFile(
                    dir=directory, delete=False, mode="w", encoding="ascii"
                ) as tmp:
                    json.dump(row, tmp, allow_nan=False)
                try:
                    os.replace(tmp.name, path)
                finally:
                    Path(tmp.name).unlink(missing_ok=True)
            except DiagnosticError as exc:
                if exc.reason not in (
                    Reason.MISSING,
                    Reason.STALE,
                    Reason.FUTURE,
                    Reason.EXPIRED,
                ):
                    raise
                if target:
                    target.unlink(missing_ok=True)
            time.sleep(1)
    finally:
        if target:
            target.unlink(missing_ok=True)


def main() -> int:
    monitor = sys.argv[1:] == ["--monitor"]
    account_only = sys.argv[1:] == ["--account-risk-check"]
    risk = sys.argv[1:] == ["--risk-check"] or account_only
    demo = sys.argv[1:] == ["--demo"] or monitor or risk
    save = sys.argv[1:] == ["--save-identity"]
    if sys.argv[1:] != ["--offline"] and not (demo or save):
        return 2
    if (demo or save) and (
        sys.platform != "win32"
        or not sys.stdin.isatty()
        or os.getenv("CI")
        or os.getenv("MT5_PASSWORD")
        or os.getenv("FIXTURE_E2E")
        or os.getenv("ALLOW_LIVE_TRADING", "false") != "false"
        or os.getenv("LIVE_EXECUTION_COMPILED", "false") != "false"
        or os.getenv("TRADING_MODE", "DEMO") != "DEMO"
        or os.getenv("MT5_READ_ONLY", "true") != "true"
    ):
        return 2
    if save:
        try:
            save_identity(identity_file(), *prompt_identity())
        except FileExistsError:
            sys.exit("Identity file already exists. No changes written.")
        print("Saved local demo identity. No terminal connection made.")
        return 0
    token = secrets.token_urlsafe(48)
    with tempfile.TemporaryDirectory(prefix="gold-reader-") as scratch:
        root = Path(scratch)
        if not monitor and not risk:
            provision(root)
        if demo:
            try:
                login, server = demo_identity(
                    Path(__file__).resolve().parents[3] / ".env", identity_file()
                )
            except (ValueError, OSError):
                sys.exit(
                    "Check the project and GoldDemoReader .env identities. No connection made."
                )
            if (
                input(
                    (
                        "Show demo balances and exposure on the local dashboard until Ctrl+C. "
                        if monitor
                        else ""
                    )
                    + "Dedicated demo only, Algo Trading off. Type DEMO: "
                )
                != "DEMO"
            ):
                return 2
            os.environ.update(
                TRADING_MODE="DEMO",
                MT5_READ_ONLY="true",
                ALLOW_LIVE_TRADING="false",
                LIVE_EXECUTION_COMPILED="false",
                MT5_SYMBOL="XAUUSDm",
                MT5_EXPECTED_DEMO_ACCOUNT=login,
                MT5_EXPECTED_DEMO_SERVER=server,
                MT5_TERMINAL_PATH=r"C:\Program Files\MetaTrader 5\terminal64.exe",
                BRIDGE_READER_TOKEN=token,
                BRIDGE_CERT=str(root / "server.pem"),
                BRIDGE_KEY=str(root / "server.key"),
                BRIDGE_CLIENT_CA=str(root / "ca.pem"),
            )
            host = checks()
            if monitor or risk:
                host.pop("tlsFilesPresent")
            if not all(host.values()):
                raise DiagnosticError(Reason.HOST)
            if risk:
                from .risk_check import permitted, restriction_report, risk_check

                with connected_terminal() as reader:
                    flags = restriction_report(reader)
                    if not permitted(flags, account_only):
                        print(json.dumps({**flags, "valuation": "BLOCKED"}))
                        return 1
                    report = risk_check(reader, account_only=account_only)
                print(json.dumps(report))
                return 0
            if monitor:
                directory = identity_file().parent.parent / "GoldDemoMonitor"
                if directory.is_symlink() or directory.is_junction():
                    raise DiagnosticError(Reason.HOST)
                directory.mkdir(exist_ok=True)
                restrict_directory(directory)
                with connected_terminal() as reader:
                    try:
                        publish(reader, directory)
                    except KeyboardInterrupt:
                        return 0
                return 1
            with connected_reader() as app:
                try:
                    result = probe(app, root, token, True)
                except (OSError, http.client.HTTPException, RuntimeError):
                    raise DiagnosticError(Reason.TRANSPORT) from None
        else:
            from unittest.mock import Mock

            reader = DemoReads(
                Mock(spec=[]),
                Identity(mode="DEMO", login=1, server="synthetic", symbol="XAUUSDm"),
                lambda: 0,
            )
            result = probe(create_app(reader, token), root, token, False)
    print(json.dumps(result))
    return 0 if all(result.get("checks", {}).values()) else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except DiagnosticError as exc:
        sys.exit(
            f"Diagnostic unavailable: {exc.reason.value}. Execution remains disabled."
        )
    except Exception:
        sys.exit(
            "Diagnostic unavailable. Check local setup, demo identity and fresh quotes."
        )
