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
- Use separate protected host settings for MT5_EXPECTED_DEMO_ACCOUNT, MT5_EXPECTED_DEMO_SERVER, MT5_SYMBOL and the absolute MT5_TERMINAL_PATH. The reader accepts XAUUSD, XAUUSD.demo and XAUUSDm after exact symbol and XAU/USD metadata checks. The offline XAUUSDm contract permits synthetic reservations and mock preflight only. The executor rejects XAUUSDm execution even with a valid signed command.
- BRIDGE_CERT, BRIDGE_KEY and BRIDGE_CLIENT_CA point to distinct local files with restricted permissions. BRIDGE_READER_TOKEN is an independent high-entropy credential. The static check cannot establish certificate validity, key ownership, terminal permissions, broker identity or trading capability.
- Never set MT5_PASSWORD. Keep identifiers, secrets, certificates and journal files off Git and outside the application environment. Share only sanitized test counts and failed check names.

## 4. Read-only host diagnostics

### Optional saved demo identity

In the Windows checkout's ignored root `.env`, fill in both fields below
without quotes. Leave the Ubuntu file unchanged. Never add passwords.

```dotenv
MT5_EXPECTED_DEMO_ACCOUNT=
MT5_EXPECTED_DEMO_SERVER=
```

Use the numeric login and exact server from the verified demo terminal.
The one-time check rejects duplicate, incomplete or conflicting identities.
Keep the file private. Leaving both fields blank retains the following
profile option and manual fallback.

### Alternative private Windows profile

From services/mt5-bridge in Windows PowerShell, run once to save the
expected demo login number and server at hidden prompts.

```powershell
.\.venv\Scripts\python.exe -m app.local_check --save-identity
```

This creates a private plaintext file at `%LOCALAPPDATA%\GoldDemoReader\.env`
without connecting to MT5. Only `MT5_EXPECTED_DEMO_ACCOUNT` and
`MT5_EXPECTED_DEMO_SERVER` are accepted. Never add a password, quotes,
comments or additional settings. Keep these values out of the project.
To change the saved identity, remove that file and repeat setup. Removing
it restores manual prompts. The command refuses to overwrite an existing file.

### One-time Windows check

From services/mt5-bridge, use the pinned Python environment and Git for
Windows with OpenSSL 3 or later in the default Program Files location.
Run `./.venv/Scripts/python.exe -m app.local_check --offline` first.
This checks mutual TLS and bearer rejection with a synthetic reader.

Only on a dedicated, independently verified demo-only Windows user with
MetaTrader 5 under C:\Program Files\MetaTrader 5, open the intended XAUUSDm
demo account. Confirm Algo Trading is off and leave it off throughout.
MT5 initialization can launch the terminal and use cached credentials.
Run `./.venv/Scripts/python.exe -m app.local_check --demo` in a local
interactive PowerShell session. Without a saved identity, enter the expected
demo login number and server at the hidden prompts. Confirm the selected
demo account with `DEMO` on every run. Never enter a password.

This generates temporary credentials, checks the host, starts the GET-only
reader on a temporary loopback port, requests the diagnostic and shuts down.
Only share the sanitized flags. A nonzero exit, missing result, false flag
or unexpected source requires investigation. No persistent setup is needed
for this one-time check. The separate port 8443 service still requires its
own credentials. No test result authorizes an order.

In Options → Experts, leave Algo Trading off. If **Disable algorithmic
trading via external Python API** is greyed out, do not enable trading to
change it. The diagnostic reports `pythonRestriction` as `SET` for two
true readings, `NOT_SET` for two false readings, `CHANGED` for different
booleans or `UNKNOWN` for missing or invalid data. Only `SET` passes the
Python check. Verify both `automatedTradingOff` and `externalPythonTradingOff`
in the diagnostic. The reader checks the [terminal flags](https://www.mql5.com/en/docs/python_metatrader5/mt5terminalinfo_py)
before and after reading and rejects quotes older than three seconds at completion.

A Windows runner is a Windows PC or virtual machine connected to the development workspace for running tests. A separate Windows operator can also run the offline ZIP locally without connecting a runner. The Mac chart indicator cannot attest to Windows order handling.

Only on a separately authorized and configured [Windows reader](market.md), request GET /internal/v1/demo-check with the existing private mTLS and reader credentials. Keep automated trading disabled. The response includes a capture time, contract version digest and checks for USD hedging, flat exposure, market execution, FOK, attached SL/TP support, full symbol mode and disabled automated trading. Missing identity, invalid symbol metadata or stale quotes fail closed. Any false check or unavailable response needs operator review. An all-true report still leaves execution disabled. Share only sanitized check names and outcomes.

The offline reconciliation tests compare [MT5 interval and position deal history](https://www.mql5.com/en/docs/python_metatrader5/mt5historydealsget_py), including previously recorded deal terms. Unconfirmed results drop prior protection claims and keep entry locks. Realized net sums reported profit, commission, swap and fee on confirmed position deals. Separate account adjustments are outside this calculation.

### Dashboard account monitor

Start the Windows chart indicator and WSL dashboard first. Use the dedicated
demo-only terminal, exact XAUUSDm symbol, saved identity and disabled Algo
Trading. From services/mt5-bridge in Windows PowerShell run

```powershell
.\.venv\Scripts\python.exe -m app.local_check --monitor
```

Confirm with DEMO only after verifying the selected account. Leave this
single process open. Ctrl+C stops it. Never enable trading to clear a warning.
The monitor uses the in-process reader and does not start a network service.
It does not need the one-time TLS diagnostic to stay open.

On a private single-user laptop, the dashboard can now show USD balance,
equity, margin, free margin and account-wide counts of positions and pending
orders. Other local processes with dashboard access can see these values.
The transient file lives under %LOCALAPPDATA%\GoldDemoMonitor. Normal exit
removes it. A crash can leave a file that expires after three seconds.
If the panel is unavailable, check both feeds, the terminal data folder,
clock and monitor console. Restart the monitor after an identity change.
The indicator itself does not identify the account. Use only one dedicated
demo account in this terminal.

The illustration uses 100 adverse ticks, 0.25% of equity, reported tick
loss and legal volume steps. It excludes costs and margin constraints.
It never grants risk approval. A passing panel cannot authorize execution.

### Diagnostic unavailable

Keep trading disabled. Use the reported code to narrow the problem.

| Code                                                        | Action                                                                                                                |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `QUOTE_MISSING`, `QUOTE_STALE`, `QUOTE_EXPIRED_DURING_READ` | Wait for a new XAUUSDm tick in Market Watch. The original tick must remain within three seconds through verification. |
| `QUOTE_AHEAD_OF_CLOCK`, `QUOTE_INVALID`                     | Check the Windows clock and broker quote quality.                                                                     |
| `TERMINAL_DISCONNECTED`, `MT5_INITIALIZATION`               | Check the dedicated demo terminal and its connection.                                                                 |
| `DEMO_IDENTITY_UNVERIFIED`                                  | Stop and compare the selected demo account with both saved identity fields locally.                                   |
| `SYMBOL_UNAVAILABLE`                                        | Verify XAUUSDm is visible and has XAU/USD metadata.                                                                   |
| `HOST_CONFIGURATION`, `LOCAL_TRANSPORT`                     | Run the offline diagnostic and verify the installed packages and local TLS setup.                                     |
| `EVIDENCE_UNAVAILABLE`                                      | No safe specific reason is available. Review locally without sharing raw errors.                                      |

## 5. Outstanding acceptance evidence

The offline drills include changed permissions and exposure during estimates,
malformed acknowledgements, stale journal writers and contradictory order
remainders. A partial exit that leaves no position is insufficient to close
the record while the entry remainder is unresolved. Compare the original
volume against confirmed entry deals plus the remaining order volume and
verify the [order state](https://www.mql5.com/en/docs/constants/tradingconstants/orderproperties)
and [reported execution terms](https://www.mql5.com/en/docs/constants/structures/mqltraderesult).
Keep UNKNOWN and CONFLICT locked for review. Do not resubmit.

Stop here for the offline handoff. No connected Windows runner is configured. The existing [reader procedure](market.md) is a separate step requiring authorization. The execution factory is unmounted. Production owner authentication, private executor mTLS hosting, broker-backed DEMO risk reservations and a signed control-plane dispatcher still require integration. There is no web start button or automatic close/repair path in this package.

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

[Offline reservation tests](../adr/0026-demo-authority.md) use ephemeral keys in disposable schemas. Leave demo_authorities empty. A LOCKED record retains risk indefinitely pending reconciliation. No operator reset or dispatch is available.

The [mutual TLS preflight test](../adr/0029-demo-preflight.md) runs with mock MT5 and temporary certificates. From the bridge directory run `python -m pytest -q tests/test_execution.py -k mutual_tls` in the test environment. No MT5 login or changes to terminal settings are needed.

## Optional Windows valuation check

From services/mt5-bridge run `.\.venv\Scripts\python.exe -m app.local_check --risk-check` only for a dedicated flat XAUUSDm demo with Algo Trading off and the external Python trading restriction set. This opens the configured terminal using the saved identity after local confirmation. If either restriction is unverified, keep trading off and stop here.

The [valuation diagnostic](../adr/0030-demo-valuation.md) prints a hypothetical minimum-volume scenario for each side to the local console. Price loss excludes commission, fees and financing. Margin is an estimate. No order check, order submission, risk approval or dashboard publication occurs. Discard unavailable or inconsistent results.

The risk check first samples both terminal restrictions twice without requesting a quote. A blocked report prints only safety flags and skips valuation. See [the diagnostic gate](../adr/0031-demo-restrictions.md). Keep Algo Trading off if the external Python checkbox is unavailable.

## Account-restricted valuation

For a dedicated flat XAUUSDm demo with account trading disabled and Algo Trading off, the separate local command is `.\.venv\Scripts\python.exe -m app.local_check --account-risk-check` from services/mt5-bridge. Confirm the selected demo on every run. It reads the saved identity and may start MT5. Leave both settings unchanged. An unset Python restriction remains visible. This diagnostic cannot establish investor login or authorize execution. See [0032](../adr/0032-account-valuation.md).
