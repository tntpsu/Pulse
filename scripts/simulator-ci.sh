#!/usr/bin/env bash
set -euo pipefail

dev_url=http://localhost:5174
sim_port=9896
relay_port=8788
flaky_port=8791
logs="$(mktemp -d)"
dev_pid=
sim_pid=
relay_pid=
flaky_pid=
# npx/vitest leave a worker child holding :8788 if only the parent is killed.
kill_tree() {
  local pid="${1:-}"
  [[ -n "$pid" ]] || return 0
  local child
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do
    kill_tree "$child"
  done
  kill "$pid" 2>/dev/null || true
  sleep 0.1
  kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null || true
}
cleanup() {
  kill_tree "$sim_pid"
  kill_tree "$dev_pid"
  kill_tree "$relay_pid"
  kill_tree "$flaky_pid"
  rm -rf "$logs"
}
trap cleanup EXIT

wait_for_http() {
  local url="$1" pid="$2" logfile="$3"
  for ((i=0; i<120; i++)); do
    if ! kill -0 "$pid" 2>/dev/null; then break; fi
    if curl -fsS --max-time 1 "$url" >/dev/null 2>&1; then return 0; fi
    sleep 0.25
  done
  printf 'Process did not start: %s\n' "$url" >&2
  sed -n '1,120p' "$logfile" >&2
  return 1
}

if curl -fsS --max-time 1 "$dev_url" >/dev/null 2>&1 ||
   curl -fsS --max-time 1 "http://127.0.0.1:$sim_port/api/ping" >/dev/null 2>&1 ||
   curl -fsS --max-time 1 "http://127.0.0.1:$relay_port/health" >/dev/null 2>&1 ||
   curl -fsS --max-time 1 "http://127.0.0.1:$flaky_port/health" >/dev/null 2>&1; then
  printf 'Dev server, simulator, relay, or flaky-mock port already in use.\n' >&2
  exit 1
fi

# Local BYO relay: Worker fetch handler + in-memory D1 over real HTTP.
# Cloudflare-parity alternative (optional):
#   cd widget-relay && npx wrangler d1 migrations apply DB --local \
#     && TOKEN_SIGNING_KEY='…' npx wrangler secret put TOKEN_SIGNING_KEY --local \
#     && npx wrangler dev --local --port 8788
RELAY_SERVE=1 RELAY_PORT="$relay_port" TOKEN_SIGNING_KEY='local-test-signing-key-32b!!!!!!!!' \
  npx vitest run widget-relay/tests/hold-server.test.ts >"$logs/relay" 2>&1 &
relay_pid=$!
wait_for_http "http://127.0.0.1:$relay_port/health" "$relay_pid" "$logs/relay"

# Flaky LAN mock for Android Wi-Fi recovery probe (fails 3 GETs then recovers).
FLAKY_FAIL_REMAINING=3 node scripts/flaky-lan-mock.mjs --port "$flaky_port" >"$logs/flaky" 2>&1 &
flaky_pid=$!
wait_for_http "http://127.0.0.1:$flaky_port/health" "$flaky_pid" "$logs/flaky"

VITE_WIDGET_RELAY_ORIGIN="http://127.0.0.1:$relay_port" \
VITE_RELAY_E2E=1 \
VITE_RETRY_PROBE_URL="http://127.0.0.1:$flaky_port/status.json" \
VITE_RETRY_E2E=1 \
  node node_modules/vite/bin/vite.js --mode simulator-test --strictPort >"$logs/vite" 2>&1 &
dev_pid=$!
wait_for_http "$dev_url" "$dev_pid" "$logs/vite"

sim="$(node -p 'require.resolve("@evenrealities/sim-" + process.platform + "-" + process.arch + "/bin/evenhub-simulator")')"
"$sim" --automation-port "$sim_port" "$dev_url" >"$logs/sim" 2>&1 &
sim_pid=$!
wait_for_http "http://127.0.0.1:$sim_port/api/ping" "$sim_pid" "$logs/sim"

PULSE_SIMULATOR_TEST=1 PULSE_RELAY_E2E=1 PULSE_RETRY_E2E=1 npm run test:e2e
