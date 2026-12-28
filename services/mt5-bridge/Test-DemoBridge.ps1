# Requires a previously synchronized locked environment. No MT5 process is started.
[CmdletBinding()]
param([switch]$CheckConfiguration)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitOperatingSystem) {
    throw 'A 64-bit Windows host is required.'
}
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
    throw 'Run uv sync --locked in services/mt5-bridge before the offline checks.'
}
Push-Location -LiteralPath $PSScriptRoot
try {
    & $python -m pytest -q tests
    if ($LASTEXITCODE -ne 0) { throw 'Offline contract tests failed.' }
    if ($CheckConfiguration) {
        & $python -m app.windows_check
        if ($LASTEXITCODE -ne 0) { throw 'Read-only Windows configuration is incomplete.' }
    }
    Write-Output 'Offline checks passed. No broker verification or authorization occurred.'
}
finally {
    Pop-Location
}
