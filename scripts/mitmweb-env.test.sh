#!/bin/bash
# Test that mitmweb-forward-proxy.sh correctly routes traffic through mitmweb.
# Aborts unless mitmweb 12+ is available.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/mitmweb-forward-proxy.sh"

MITM_VERSION_LINE="$(mitmweb --version | head -n 1)"
MITM_MAJOR="$(printf '%s\n' "$MITM_VERSION_LINE" | sed -n 's/^Mitmproxy: \([0-9][0-9]*\)\..*/\1/p')"
if [ -z "$MITM_MAJOR" ] || [ "$MITM_MAJOR" -lt 12 ]; then
  echo "FAIL: mitmweb 12+ is required, got: ${MITM_VERSION_LINE:-unknown}" >&2
  exit 1
fi

PASS=0
FAIL=0
FETCH_TARGET="https://httpbin.org/get"
WSS_TARGET="wss://echo.websocket.org"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

curl -sk --max-time 15 "$FETCH_TARGET" > "$TMP/curl.out" 2>&1 &
PID_CURL=$!

timeout 15 node -e "
  fetch('$FETCH_TARGET').then(r=>r.json()).then(j=>console.log(JSON.stringify(j))).catch(e=>console.error(e.message))
" > "$TMP/node.out" 2>&1 &
PID_NODE=$!

timeout 15 bun -e "
  const r = await fetch('$FETCH_TARGET');
  const j = await r.json();
  console.log(JSON.stringify(j));
" > "$TMP/bun.out" 2>&1 &
PID_BUN=$!

timeout 15 node --input-type=module \
  --loader "data:text/javascript,import{createRequire}from'module';const r=createRequire('$SCRIPT_DIR/../packages/source-stripe/package.json');import.meta.resolve=s=>r.resolve(s);" \
  <<EOF2 > "$TMP/ws.out" 2>&1 &
import { createRequire } from 'module';
const require = createRequire('$SCRIPT_DIR/../packages/source-stripe/package.json');
const { WebSocket } = require('ws');
const { HttpsProxyAgent } = require('https-proxy-agent');
const agent = new HttpsProxyAgent('$MITM_PROXY');
const ws = new WebSocket('$WSS_TARGET', { agent });
ws.on('open', () => ws.send('probe'));
ws.on('message', (d) => {
  // The echo server sends a greeting before it echoes our probe.
  if (d.toString() !== 'probe') return;
  console.log(JSON.stringify({ echo: d.toString() }));
  ws.close();
  process.exit(0);
});
ws.on('error', (e) => { console.error(e.message); process.exit(1); });
setTimeout(() => { console.error('timeout'); process.exit(1); }, 12000);
EOF2
PID_WS=$!

wait $PID_CURL $PID_NODE $PID_BUN $PID_WS 2>/dev/null || true

echo ""
echo "mitmweb version: $MITM_VERSION_LINE"
for runtime in curl node bun; do
  file="$TMP/$runtime.out"
  origin=$(grep -o '"origin":\s*"[^"]*"' "$file" 2>/dev/null | head -1 | cut -d'"' -f4)
  if [ -z "$origin" ]; then
    origin=$(grep -o '"origin": "[^"]*"' "$file" 2>/dev/null | head -1 | cut -d'"' -f4)
  fi
  if [ -n "$origin" ]; then
    echo "PASS: $runtime fetch (origin=$origin)"
    PASS=$((PASS + 1))
  else
    echo "FAIL: $runtime fetch"
    echo "  output: $(head -5 "$file" 2>/dev/null)"
    FAIL=$((FAIL + 1))
  fi
done

if grep -Fxq '{"echo":"probe"}' "$TMP/ws.out"; then
  echo "PASS: ws WebSocket (echo=probe)"
  PASS=$((PASS + 1))
else
  echo "FAIL: ws WebSocket"
  echo "  output: $(head -5 "$TMP/ws.out" 2>/dev/null)"
  FAIL=$((FAIL + 1))
fi

echo ""
echo "--- Results: $PASS passed, $FAIL failed ---"
[ "$FAIL" -eq 0 ]
