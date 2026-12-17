#!/usr/bin/env bash
# Test the Docker image via the stateless HTTP API.
#
# Usage:
#   ./scripts/docker-test.sh           # build & test local image
#   ./scripts/docker-test.sh local     # same as above
#   ./scripts/docker-test.sh prod      # test stripe/sync-engine:latest (no build)
#   ./scripts/docker-test.sh <image>   # test a specific image (no build)
#
# Required env: STRIPE_API_KEY
# Optional env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GOOGLE_SPREADSHEET_ID
# Optional env: POSTGRES_URL (for Postgres write test)
set -euo pipefail

MODE="${1:-local}"

case "$MODE" in
  -h|--help|help)
    echo "Usage: $0 [local|prod|<image>]"
    echo ""
    echo "  local          Build from source and test (default)"
    echo "  prod           Pull and test stripe/sync-engine:latest"
    echo "  <image>        Test a specific image, e.g. sync-engine:test"
    echo ""
    echo "Required env: STRIPE_API_KEY"
    echo "Optional env: POSTGRES_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,"
    echo "              GOOGLE_REFRESH_TOKEN, GOOGLE_SPREADSHEET_ID"
    exit 0
    ;;
  local)
    IMAGE="sync-engine:test"
    BUILD=true
    ;;
  prod)
    IMAGE="stripe/sync-engine:v2"
    BUILD=false
    ;;
  *)
    IMAGE="$MODE"
    BUILD=false
    ;;
esac

CONTAINER="sync-engine-docker-test-$$"
PORT="${PORT:-3199}"

cleanup() { docker rm -f "$CONTAINER" >/dev/null 2>&1 || true; }
trap cleanup EXIT

if $BUILD; then
  REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
  echo "==> Building $IMAGE"
  docker build -t "$IMAGE" "$REPO_ROOT"
fi

# Use --network host on Linux (CI), port mapping + host.docker.internal on Mac
if [ "$(uname)" = "Linux" ]; then
  echo "==> Starting $IMAGE (host network, PORT=$PORT)"
  docker run -d --name "$CONTAINER" --network host -e PORT="$PORT" "$IMAGE"
  DOCKER_HOST_ADDR="localhost"
else
  echo "==> Starting $IMAGE on :$PORT"
  docker run -d --name "$CONTAINER" -p "$PORT:3000" --add-host=host.docker.internal:host-gateway "$IMAGE"
  DOCKER_HOST_ADDR="host.docker.internal"
fi

echo "==> Waiting for health..."
for i in $(seq 1 20); do
  if curl -sf "http://localhost:$PORT/health" >/dev/null; then
    echo "    OK"
    break
  fi
  [ "$i" -eq 20 ] && { echo "FAIL: health check timed out"; exit 1; }
  sleep 0.5
done

# --- 1) Read from Stripe ---
echo "==> Reading from Stripe (/pipeline_read)"
READ_PARAMS=$(printf '{"source":{"type":"stripe","stripe":{"api_key":"%s","backfill_limit":5}},"destination":{"type":"postgres","postgres":{"url":"postgres://unused:5432/db","schema":"stripe"}},"streams":[{"name":"products"}]}' "$STRIPE_API_KEY")

STRIPE_OUTPUT=$(curl -s --max-time 60 -X POST "http://localhost:$PORT/pipeline_read" \
  -H "Content-Type: application/json" \
  -d "{\"pipeline\":$READ_PARAMS}")

RECORD_COUNT=$(echo "$STRIPE_OUTPUT" | grep -c '"type":"record"' || true)
echo "    Got $RECORD_COUNT record(s)"
echo "$STRIPE_OUTPUT" | head -3 || true
[ "$RECORD_COUNT" -gt 0 ] || { echo "FAIL: no records from Stripe"; exit 1; }

# --- 2) Write to Google Sheets ---
if [ -n "${GOOGLE_CLIENT_ID:-}" ]; then
  echo "==> Writing to Google Sheets (/pipeline_write)"
  SHEETS_PARAMS=$(printf '{"source":{"type":"stripe","stripe":{"api_key":"%s"}},"destination":{"type":"google_sheets","google_sheets":{"client_id":"%s","client_secret":"%s","access_token":"unused","refresh_token":"%s","spreadsheet_id":"%s"}}}' \
    "$STRIPE_API_KEY" "$GOOGLE_CLIENT_ID" "$GOOGLE_CLIENT_SECRET" "$GOOGLE_REFRESH_TOKEN" "$GOOGLE_SPREADSHEET_ID")

  # Convert NDJSON output to JSON array for stdin field
  RECORDS_ARRAY=$(echo "$STRIPE_OUTPUT" | grep -v '^$' | jq -s '.')
  SHEETS_OUTPUT=$(curl -s --max-time 60 -X POST "http://localhost:$PORT/pipeline_write" \
    -H "Content-Type: application/json" \
    -d "$(jq -n --argjson p "$SHEETS_PARAMS" --argjson m "$RECORDS_ARRAY" '{"pipeline":$p,"stdin":$m}')")

  echo "$SHEETS_OUTPUT" | head -3 || true
  echo "    Sheet: https://docs.google.com/spreadsheets/d/$GOOGLE_SPREADSHEET_ID"
else
  echo "==> Skipping Google Sheets write (GOOGLE_CLIENT_ID not set)"
fi

# --- 3) Write to Postgres ---
if [ -n "${POSTGRES_URL:-}" ]; then
  # Rewrite localhost for Docker container access
  DOCKER_PG_URL="${POSTGRES_URL//localhost/$DOCKER_HOST_ADDR}"
  echo "==> Setting up Postgres (/pipeline_setup) → $DOCKER_PG_URL"
  PG_PARAMS=$(printf '{"source":{"type":"stripe","stripe":{"api_key":"%s"}},"destination":{"type":"postgres","postgres":{"url":"%s","schema":"stripe_docker_test"}}}' \
    "$STRIPE_API_KEY" "$DOCKER_PG_URL")

  curl -sf --max-time 30 -X POST "http://localhost:$PORT/pipeline_setup" \
    -H "Content-Type: application/json" \
    -d "{\"pipeline\":$PG_PARAMS}" && echo "    OK" || echo "    setup returned non-204 (may be fine)"

  echo "==> Writing to Postgres (/pipeline_write)"
  PG_RECORDS_ARRAY=$(echo "$STRIPE_OUTPUT" | grep -v '^$' | jq -s '.')
  PG_WRITE_OUTPUT=$(curl -s --max-time 60 -X POST "http://localhost:$PORT/pipeline_write" \
    -H "Content-Type: application/json" \
    -d "$(jq -n --argjson p "$PG_PARAMS" --argjson m "$PG_RECORDS_ARRAY" '{"pipeline":$p,"stdin":$m}')")
  echo "$PG_WRITE_OUTPUT" | head -3 || true
  echo "    Database: $POSTGRES_URL schema=stripe_docker_test"
else
  echo "==> Skipping Postgres write (POSTGRES_URL not set)"
fi

# --- 4) Removed internal query endpoint ---
echo "==> Testing /internal/query is unavailable"
QUERY_STATUS=$(curl -s --max-time 30 -o /dev/null -w '%{http_code}' \
  -X POST "http://localhost:$PORT/internal/query" \
  -H "Content-Type: application/json" \
  -d '{"sql":"SELECT 1"}')
[ "$QUERY_STATUS" = "404" ] || { echo "FAIL: /internal/query returned $QUERY_STATUS, expected 404"; exit 1; }
echo "    OK"

echo "==> Done"
