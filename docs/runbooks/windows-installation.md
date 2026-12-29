# Trading Agent — Windows installation guide

Use this guide for a fresh installation on a 64-bit Intel or AMD Windows 11 laptop. The dashboard and analysis services run in Ubuntu through Windows Subsystem for Linux (WSL2). MetaTrader 5 (MT5) and its Python bridge run directly on Windows.

Steps 1–11 start the dashboard in paused PAPER mode with the December 1 simulated chart. Step 13 optionally connects a read-only native Windows chart. The Python bridge in Step 14 remains independent.

Keep Algo Trading disabled. Use a dedicated demo account only. These instructions do not authorize orders, enable live trading or require a VPS.

## 1. Check requirements

- Windows 11 x64 with hardware virtualization enabled
- Administrator access for WSL and Docker Desktop installation
- 16 GB RAM and 30 GB free disk space recommended
- Access to the [GitHub repository](https://github.com/carlo23113/trading-agent)
- A dedicated MT5 demo account for Step 13
- Optional OpenAI API key for Step 12

Use **PowerShell** for Windows tasks and **Ubuntu** for the application. Keep the two checkouts separate. Their Python environments and installed dependencies are platform-specific.

## 2. Install WSL2

Open **PowerShell as Administrator** and run:

```powershell
wsl --install -d Ubuntu
```

Restart Windows if prompted. Open Ubuntu from the Start menu and create your Linux username and password. In PowerShell, verify the installation:

```powershell
wsl --update
wsl --list --verbose
```

Ubuntu should show version 2. If it shows version 1, run `wsl --set-version Ubuntu 2` using the exact distribution name from the list.

See [Microsoft's WSL installation guide](https://learn.microsoft.com/en-us/windows/wsl/install).

## 3. Install Docker Desktop

1. Download and install [Docker Desktop for Windows](https://www.docker.com/products/docker-desktop/).
2. Start Docker Desktop. Under **Settings → General**, enable the WSL 2 engine.
3. Under **Settings → Resources → WSL Integration**, enable Ubuntu.
4. Select **Apply & Restart** and wait for Docker to start.

See [Docker's WSL integration guide](https://docs.docker.com/desktop/features/wsl/).

## 4. Install Ubuntu dependencies

**Use the Ubuntu terminal for Steps 4–12.**

```bash
sudo apt update
sudo apt install -y git curl build-essential unzip xz-utils ca-certificates
docker --version
docker compose version
docker info
```

If Docker cannot connect, check that Docker Desktop is running and that integration is enabled for this Ubuntu distribution.

## 5. Install Node.js 24.16.0

Run in Ubuntu on an x64 laptop:

```bash
cd ~
curl -fsSLO https://nodejs.org/dist/v24.16.0/node-v24.16.0-linux-x64.tar.xz
curl -fsSLO https://nodejs.org/dist/v24.16.0/SHASUMS256.txt
grep ' node-v24.16.0-linux-x64.tar.xz$' SHASUMS256.txt | sha256sum -c -
```

Continue only if the checksum reports `OK`.

```bash
mkdir -p ~/.local/node
tar -xJf node-v24.16.0-linux-x64.tar.xz -C ~/.local/node --strip-components=1
echo 'export PATH="$HOME/.local/node/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc
node -v
npm -v
```

Expect Node.js `v24.16.0`.

## 6. Install pnpm, uv and Python

```bash
corepack enable
corepack prepare pnpm@10.32.1 --activate
pnpm -v
curl -LsSf https://astral.sh/uv/0.10.9/install.sh | sh
source "$HOME/.local/bin/env"
uv python install 3.12
uv --version
uv python list
```

Check for pnpm 10.32.1, uv 0.10.9 and Python 3.12. See the [uv installation guide](https://docs.astral.sh/uv/getting-started/installation/).

## 7. Download the application

```bash
cd ~
git clone https://github.com/carlo23113/trading-agent.git
cd ~/trading-agent
git status
git log -1 --oneline
```

Use your authorized GitHub sign-in if prompted. This guide was checked against commit `f74c3eb`. A newer checkout may have different setup requirements. Keep the application under the Ubuntu home directory.

## 8. Install project dependencies

From `~/trading-agent` in Ubuntu:

```bash
pnpm install --frozen-lockfile
uv sync --locked --project services/analysis
uv sync --locked --project services/mt5-bridge
```

The Ubuntu bridge environment supports offline tests. Step 14 creates a separate Windows environment for the native MT5 package.

## 9. Initialize the local environment once

```bash
pnpm init:local
```

This creates a private root `.env` with random local database credentials. Keep it for the lifetime of the database volume. If the file already exists, stop and check which installation it belongs to before proceeding. Do not copy your Mac credentials or put OpenAI or broker credentials in the root file.

Defaults are paused PAPER, simulator execution, mock AI and live trading disabled.

## 10. Initialize PostgreSQL and Redis

With Docker Desktop running, use the new local project database only:

```bash
docker compose up -d --wait postgres redis
docker compose ps
```

Confirm both services are healthy. Then run:

```bash
pnpm db:migrate:dev
pnpm db:seed:fixtures
```

## 11. Start the dashboard

```bash
npm run dev
```

Leave this terminal open. You can also use `pnpm dev`. Open the dashboard in your Windows browser.

| Service         | Local address                                                       |
| --------------- | ------------------------------------------------------------------- |
| Dashboard       | [localhost:3000](http://localhost:3000)                             |
| API health      | [localhost:3100/api/v1/health](http://localhost:3100/api/v1/health) |
| API readiness   | [localhost:3100/api/v1/ready](http://localhost:3100/api/v1/ready)   |
| Python analysis | 127.0.0.1:8000                                                      |
| PostgreSQL      | 127.0.0.1:55432                                                     |
| Redis           | 127.0.0.1:6379                                                      |

Expect **PAPER · SIMULATED** and **Entries paused**. If readiness fails, check Docker health, migration and seed output, and the analysis service logs. Stop the application with Ctrl+C.

## 12. Save an OpenAI key (optional)

Skip this step for local simulation. To prepare a key, open a second Ubuntu terminal:

```bash
cd ~/trading-agent
npm run demo:key
```

At the hidden prompt, paste the key with Ctrl+Shift+V and press Enter. The default helper saves it in `services/analysis/.env`, a private, Git-ignored plaintext file.

For a private Windows checkout with the WSL reference configured, edit the
single unquoted `OPENAI_API_KEY` entry in the Windows root `.env` instead.
Restrict the file to your Windows user and keep it out of Git and shared backups.
The Ubuntu analysis service's private mode-0600 file then contains only
`WINDOWS_REVIEW_FILE=/mnt/c/Users/Your Name/path/to/trading-agent/.env`.
Keep the Ubuntu root file free of provider keys. Never source the Windows
file in a shell or print its contents. Each dashboard review reads the
current value. Moving the checkout requires updating the reference.

Saving a key does not start paid reviews. Leave reviews off during setup.

## 13. Install MetaTrader 5 on Windows

1. Download the Windows terminal from your broker or [MetaTrader 5](https://www.metatrader5.com/en/download).
2. Install and launch it directly on Windows.
3. Select **File → Login to Trade Account** and sign in to the dedicated demo account.
4. Verify that the account is labeled **Demo**. Stop if the account type is uncertain.
5. Press Ctrl+M to open Market Watch. Find your broker's gold symbol, such as `XAUUSDm`, and open its chart.
6. Leave **Algo Trading off**. Keep external Python trading disabled.

### Optional XAUUSDm dashboard feed

Use a checkout containing ADR 0016 on both sides. If the change exists only
in your Windows working tree, copy the updated packages/storage/mac-feed.ts
into the matching Ubuntu checkout before restarting the app.

1. In the verified demo terminal choose **File → Open Data Folder**. Under
   MQL5/Indicators, compile the repository's services/mac-feed/GoldDemoFeed.mq5
   using MetaEditor if GoldDemoFeed.ex5 is not already installed.
2. Refresh Navigator → Indicators and attach GoldDemoFeed to exactly one
   XAUUSDm demo chart. Keep DLLs and Algo Trading off. Copy the full Windows
   path of that terminal's MQL5/Files folder from Explorer.
3. Stop the development server with Ctrl+C. In Ubuntu, from the project
   directory, run the following and paste the folder path without quotes.

```bash
read -r -p "MT5 Files folder: " folder
export WSL_GOLD_FILES="$(wslpath -u "$folder")"
npm run dev
```

Use the standard C drive profile under AppData/Roaming/MetaQuotes/Terminal
with a 32-digit hexadecimal terminal directory. Keep its Windows permissions
private. Repeat the export in each new shell. Confirm **MT5 DEMO · READ ONLY**
and compare bid, ask and candle times against MT5. Stop the indicator and
verify the demo feed becomes unavailable after freshness expires. The paper
replay stays independent. To disconnect, remove the indicator, unset
WSL_GOLD_FILES and restart the application.

## 14. Prepare the native Windows bridge

Switch to **Windows PowerShell**. Install Git and 64-bit Python 3.12 if needed:

```powershell
winget install --id Git.Git -e
winget install --id Python.Python.3.12 -e --architecture x64
```

Close and reopen PowerShell. Check the Python installation and install the pinned uv version:

```powershell
py -3.12 --version
py -3.12 -m pip install uv==0.10.9
py -3.12 -m uv --version
```

Create the separate native Windows checkout:

```powershell
Set-Location $HOME
git clone https://github.com/carlo23113/trading-agent.git trading-agent-windows
Set-Location trading-agent-windows\services\mt5-bridge
py -3.12 -m uv sync --locked --python 3.12
```

Run the offline tests and verify the installed package version:

```powershell
.\.venv\Scripts\python.exe -m pytest -q tests
.\.venv\Scripts\python.exe -c "import MetaTrader5 as mt5; print(mt5.__version__)"
```

At the reference commit, the bridge has 92 offline tests and pins MetaTrader5 5.0.6231. The version check does not initialize the terminal. A passing test suite does not establish broker connectivity.

**Stop here for native bridge setup.** The authenticated Python reader needs separate configuration. The Step 13 dashboard indicator works independently. See the [Windows bridge checklist](demo-bridge.md) and [market data runbook](market.md). Keep credentials on the Windows host.

## 15. Verify the application

Return to Ubuntu. Stop the development server with Ctrl+C before running the browser build. Keep Docker Desktop, PostgreSQL and Redis running.

```bash
cd ~/trading-agent
pnpm lint
pnpm typecheck
pnpm test
pnpm exec playwright install --with-deps chromium --only-shell
pnpm test:e2e
```

Reference results at `f74c3eb` were 181 TypeScript tests, 81 Python analysis tests, 92 bridge tests and 13 integration tests, for 367 total. The 92 bridge tests are the same suite run separately in Step 14. These counts are a baseline from the development checkout. Verify the results on your laptop.

## 16. Daily startup and shutdown

Start Docker Desktop. Open Ubuntu and run:

```bash
cd ~/trading-agent
docker compose up -d --wait postgres redis
npm run dev
```

Open [the dashboard](http://localhost:3000). You can open MT5 separately to view demo quotes. The simulated dashboard does not require MT5 to be open.

Stop the app with Ctrl+C. To stop the local database containers while retaining their data, run:

```bash
docker compose down
```

Keep the root `.env` and database volume. Daily startup does not require reinstalling dependencies, running `init:local` or reseeding the database.
