"""Rebuild the credential-free offline Windows bridge package."""
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
service = root / "services" / "mt5-bridge"
files = [
    root / "docs/adr/0008-demo-boundary.md",
    root / "docs/adr/0015-demo-reconciliation.md",
    root / "docs/runbooks/demo-bridge.md",
    root / "docs/runbooks/market.md",
    service / "Test-DemoBridge.ps1",
    service / "pyproject.toml",
    service / "uv.lock",
    *(service / "app").glob("*.py"),
    *(service / "tests").glob("*.py"),
]
target = root / "reports/bridge/demo-bridge-offline.zip"
target.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(target, "w") as archive:
    for file in sorted(files):
        if file.is_symlink() or not file.is_file():
            raise ValueError("Unexpected package source")
        entry = ZipInfo(file.relative_to(root).as_posix())
        archive.writestr(entry, file.read_bytes(), compress_type=ZIP_DEFLATED)
checksum = sha256(target.read_bytes()).hexdigest()
target.with_suffix(".zip.sha256").write_text(f"{checksum}  {target.name}\n")
print(checksum, target.name)
