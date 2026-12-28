#!/bin/sh
set -eu
case "$1" in analysis|mt5-bridge) ;; *) exit 2 ;; esac
cd "$(dirname "$0")/../services/$1"
shift
if command -v uv >/dev/null 2>&1; then
  runner=uv
elif [ -x ../../.tools/bin/uv ]; then
  runner=../../.tools/bin/uv
else
  echo "Python services require uv. Install uv 0.10.9 on PATH or in .tools/bin." >&2
  exit 127
fi
exec "$runner" run --locked "$@"
