"""No terminal import, network request, login, credential readout or broker write."""

import json
import os
import struct
import sys
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

from .adapter import Identity

PIN = "5.0.6231"


def checks() -> dict[str, bool]:
    try:
        installed = version("MetaTrader5") == PIN
    except PackageNotFoundError:
        installed = False
    try:
        Identity.model_validate(
            dict(
                login=os.getenv("MT5_EXPECTED_DEMO_ACCOUNT"),
                server=os.getenv("MT5_EXPECTED_DEMO_SERVER"),
                mode=os.getenv("TRADING_MODE"),
                symbol=os.getenv("MT5_SYMBOL"),
            )
        )
        identity = True
    except ValueError:
        identity = False
    path = Path(os.getenv("MT5_TERMINAL_PATH", ""))
    credentials = [
        Path(os.getenv(k, ""))
        for k in ("BRIDGE_CLIENT_CA", "BRIDGE_KEY", "BRIDGE_CERT")
    ]
    reader = os.getenv("BRIDGE_READER_TOKEN", "")
    return {
        "windows64": sys.platform == "win32" and struct.calcsize("P") == 8,
        "python312": sys.version_info[:2] == (3, 12),
        "mt5DistributionPinned": installed,
        "dedicatedTerminalPath": path.is_absolute()
        and path.name.lower() == "terminal64.exe"
        and path.is_file(),
        "expectedDemoIdentityConfigured": identity,
        "readOnly": os.getenv("MT5_READ_ONLY") == "true",
        "liveFlagsOff": all(
            os.getenv(k) == "false"
            for k in ("ALLOW_LIVE_TRADING", "LIVE_EXECUTION_COMPILED")
        ),
        "noPasswordInEnvironment": not os.getenv("MT5_PASSWORD"),
        "readerCredentialConfigured": reader.isascii()
        and len(reader) >= 32
        and reader.isprintable(),
        "tlsFilesPresent": len(set(credentials)) == 3
        and all(p.is_absolute() and p.is_file() for p in credentials),
        "terminalModuleNotLoaded": "MetaTrader5" not in sys.modules,
    }


def main() -> int:
    results = checks()
    print(
        json.dumps(
            {
                "kind": "OFFLINE_CONFIGURATION_ONLY",
                "checks": results,
                "brokerVerified": False,
                "executionEnabled": False,
            },
            indent=2,
        )
    )
    return 0 if all(results.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
