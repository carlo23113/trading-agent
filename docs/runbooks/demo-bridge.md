# Phase 7 · Windows offline checklist

This package is for local checks on a dedicated Windows demo host. It contains no account settings, credentials or operating journal. It does not launch MT5, log in, connect to a broker, submit orders or start an HTTP service when running the commands below. Keep automated trading disabled. Never point this project at a shared terminal or real-money account.

## 1. Verify the package

Use a restricted Windows user. In PowerShell, from the folder containing the ZIP and its checksum file, compare the digest before extraction.

```powershell
$expected = (Get-Content -LiteralPath .\demo-bridge-offline.zip.sha256 -Raw).Split(' ')[0]
$actual = (Get-FileHash -LiteralPath .\demo-bridge-offline.zip -Algorithm SHA256).Hash
if ($actual -ne $expected) { throw 'Archive checksum mismatch' }
Expand-Archive -LiteralPath .\demo-bridge-offline.zip -DestinationPath .\bridge-review
Set-Location .\bridge-review\services\mt5-bridge
```

The checksum detects transfer errors. Verify the source separately. If using the repository checkout directly, start in services/mt5-bridge.

## 2. Prepare Python and run the offline drills

Use 64-bit Windows, CPython 3.12 x64 and uv 0.10.9. Installation may access the package registry. For an isolated machine, provision Python and the matching Windows uv cache beforehand and use `uv sync --locked --offline`. Do not copy a macOS virtual environment. The existing lock pins the Windows MetaTrader5 distribution to 5.0.6231.

```powershell
uv sync --locked --python 3.12
if ($LASTEXITCODE -ne 0) { throw 'Locked installation failed' }
.\Test-DemoBridge.ps1
```

The script runs the Python tests with fake terminal objects and temporary SQLite files. It requires no credentials, network access or terminal. If PowerShell execution policy blocks the script, keep the policy in place and run `.\.venv\Scripts\python.exe -m pytest -q tests` from the same folder. A pass provides software evidence only.

## 3. Optional static configuration check

Only after preparing the separate **read-only** environment, run

```powershell
.\Test-DemoBridge.ps1 -CheckConfiguration
```

The equivalent Python command is `.\.venv\Scripts\python.exe -m app.windows_check`. It checks installed package metadata, file presence and settings without importing the terminal module. It prints booleans only. A missing setting returns a failing exit code. The diagnostic always reports brokerVerified and executionEnabled as false.

- Keep TRADING_MODE set to DEMO, MT5_READ_ONLY true, ALLOW_LIVE_TRADING false and LIVE_EXECUTION_COMPILED false.
- Use separate protected host settings for MT5_EXPECTED_DEMO_ACCOUNT, MT5_EXPECTED_DEMO_SERVER, MT5_SYMBOL and the absolute MT5_TERMINAL_PATH. The reader accepts XAUUSD, XAUUSD.demo and XAUUSDm after exact symbol and XAU/USD metadata checks. The offline executor contract retains its original XAUUSD and XAUUSD.demo allowlist.
- BRIDGE_CERT, BRIDGE_KEY and BRIDGE_CLIENT_CA point to distinct local files with restricted permissions. BRIDGE_READER_TOKEN is an independent high-entropy credential. The static check cannot establish certificate validity, key ownership, terminal permissions, broker identity or trading capability.
- Never set MT5_PASSWORD. Keep identifiers, secrets, certificates and journal files off Git and outside the application environment. Share only sanitized test counts and failed check names.

## 4. Read-only host diagnostics

A Windows runner is a Windows PC or virtual machine connected to the development workspace for running tests. A separate Windows operator can also run the offline ZIP locally without connecting a runner. The Mac chart indicator cannot attest to Windows order handling.

Only on a separately authorized and configured [Windows reader](market.md), request GET /internal/v1/demo-check with the existing private mTLS and reader credentials. Keep automated trading disabled. The response includes a capture time, contract version digest and checks for USD hedging, flat exposure, market execution, FOK, attached SL/TP support, full symbol mode and disabled automated trading. Missing identity, invalid symbol metadata or stale quotes fail closed. Any false check or unavailable response needs operator review. An all-true report still leaves execution disabled. Share only sanitized check names and outcomes.

The offline reconciliation tests compare [MT5 interval and position deal history](https://www.mql5.com/en/docs/python_metatrader5/mt5historydealsget_py), including previously recorded deal terms. Unconfirmed results drop prior protection claims and keep entry locks. Realized net sums reported profit, commission, swap and fee on confirmed position deals. Separate account adjustments are outside this calculation.

## 5. Outstanding acceptance evidence

Stop here for the offline handoff. No connected Windows runner is configured. The existing [reader procedure](market.md) is a separate step requiring authorization. The execution factory is unmounted. Production owner authentication, private executor mTLS hosting, DEMO risk reservations and a signed control-plane dispatcher still require integration. There is no web start button or automatic close/repair path in this package.

For future supervised demo acceptance, record the following under an approved test plan.

| Check     | Required evidence                                                                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity  | Dedicated account and server independently confirmed, terminal reports DEMO, USD retail hedging, no unexpected positions or orders                             |
| Contract  | Validated symbol, lot step, stops, freeze level, FOK and market execution support, permissions, tick value, calendar, session, execution costs and policy hash |
| Rejection | Broker check or send retcode, matching journal, no fill, unchanged exposure and reconciled reservation                                                         |
| Fill      | Authorized command and timestamps, order and deal references, actual quantity, prices and fees, current position identifier and exact SL and TP                |
| Recovery  | Uncertain result blocks resubmission, restarted bridge remains paused, order history and position evidence agree, partial remainder accounted for              |
| Emergency | Managed exposure reviewed, verified close or cancellation, final flat reconciliation and operator sign-off                                                     |

On a mismatch, disconnect, unprotected exposure or ambiguous response, keep new entries halted. Retain the journal and reservation. Review orders, deals and open positions in the dedicated demo terminal. If protection is absent, use the authorized manual demo emergency procedure and verify the resulting state independently. Never clear the journal, force a retry or treat an acknowledgement as a fill. There is no automated promotion.

Reference the official [order request fields](https://www.mql5.com/en/docs/python_metatrader5/mt5ordersend_py), [trade-server return codes](https://www.mql5.com/en/docs/constants/errorswarnings/enum_trade_return_codes) and [deal history](https://www.mql5.com/en/docs/python_metatrader5/mt5historydealsget_py) when reviewing broker evidence.
