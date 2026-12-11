#!/usr/bin/env bash
# Runs the live Tap test (apps/indexer/src/tap-live.test.ts). The test reports any missing variables.
#   tools/tap-live.sh          external mode: TAP_LIVE_URL, TAP_LIVE_IDENTIFIER, TAP_LIVE_APP_PASSWORD, TEST_DATABASE_URL
#   tools/tap-live.sh --local  managed mode: a local PLC directory, PDS and the pinned Tap image in Docker
#                              (or TAP_LIVE_TAP_BIN), plus TEST_DATABASE_URL. Nothing leaves the machine.
# See docs/testing-live-tap-v1.md. Stop any other consumer of the same Tap first.
set -euo pipefail

cd "$(dirname "$0")/.."
if [ "${1:-}" = "--local" ]; then
  if [ -z "${TAP_LIVE_TAP_BIN:-}" ] && ! docker info >/dev/null 2>&1; then
    echo "tap-live: --local needs Docker, or TAP_LIVE_TAP_BIN set to a Tap binary built from the pinned tag." >&2
    exit 2
  fi
  export LIVE_TAP_TEST=1
  npm ci --prefix apps/indexer/live-stack
fi
pnpm --filter @blueyvatar/core build
exec pnpm --filter @blueyvatar/indexer test:tap-live
