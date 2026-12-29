#!/bin/sh
set -eu
web=$1
settings=$(node dist/scripts/check.js)
# Only validated, whitespace-free model pins and integer limits are emitted.
set -- $settings
export LLM_PROVIDER="$1" LLM_MODEL="$2" LLM_ALLOW_PAID="$3" LLM_TIMEOUT_MS="$4" LLM_MAX_TOOL_CALLS="$5"
if [ "$LLM_PROVIDER" = MOCK ]; then unset OPENAI_API_KEY; fi
MARKET_READ_TOKEN=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
export MARKET_READ_TOKEN
REVIEW_CONTROL_TOKEN=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
export REVIEW_CONTROL_TOKEN
ANALYSIS_READ_TOKEN=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
export ANALYSIS_READ_TOKEN
port=8000
if [ "${FIXTURE_E2E:-}" = 1 ]; then port=8300; fi
exec concurrently --shell sh -k "unset ANALYSIS_READ_TOKEN OPENAI_API_KEY; $web" "unset ANALYSIS_READ_TOKEN OPENAI_API_KEY; node dist/apps/api/src/main.js" "unset REVIEW_CONTROL_TOKEN MARKET_READ_TOKEN OPENAI_API_KEY; node dist/apps/worker/src/main.js" "unset REVIEW_CONTROL_TOKEN MARKET_READ_TOKEN; sh scripts/python-service.sh analysis uvicorn app.main:app --host 127.0.0.1 --port $port --no-access-log"
