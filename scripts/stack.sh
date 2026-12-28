#!/bin/sh
set -eu
node dist/scripts/check.js
MARKET_READ_TOKEN=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
export MARKET_READ_TOKEN
ANALYSIS_READ_TOKEN=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
export ANALYSIS_READ_TOKEN
port=8000
if [ "${FIXTURE_E2E:-}" = 1 ]; then port=8300; fi
exec concurrently -k "unset ANALYSIS_READ_TOKEN; $1" "unset ANALYSIS_READ_TOKEN; node dist/apps/api/src/main.js" "unset MARKET_READ_TOKEN; node dist/apps/worker/src/main.js" "unset MARKET_READ_TOKEN; sh scripts/python-service.sh analysis uvicorn app.main:app --host 127.0.0.1 --port $port --no-access-log"
