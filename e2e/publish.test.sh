#!/usr/bin/env bash
#
# E2E test: publish all packages to a local npm registry (Verdaccio), then
# verify that `npx @stripe/sync-engine` works from a clean temp directory —
# exactly as an end-user would install and run the CLI.
#
# Prerequisites:
#   - Local Verdaccio running: docker compose --profile npm-registry up -d npm-registry
#   - All packages built (pnpm build)
#
# Usage:
#   bash e2e/publish.test.sh
#   NPM_REGISTRY=http://localhost:4873 bash e2e/publish.test.sh
#

set -euo pipefail

REGISTRY="${NPM_REGISTRY:-http://localhost:4873}"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMPDIR_BASE=$(mktemp -d)
ENGINE_VERSION=$(node -p "require('$REPO_ROOT/apps/engine/package.json').version")

# Ensure npm/npx don't route localhost through a proxy
export no_proxy="${no_proxy:-}${no_proxy:+,}localhost,127.0.0.1"

cleanup() {
  rm -rf "$TMPDIR_BASE"
}
trap cleanup EXIT

echo "=== E2E Publish Test ==="
echo "Registry: $REGISTRY"
echo "Temp dir: $TMPDIR_BASE"
echo ""

# ---------------------------------------------------------------------------
# Step 1: Check local registry
# ---------------------------------------------------------------------------
echo "--- Step 1: Checking registry ---"
if ! curl -sf "$REGISTRY/-/ping" > /dev/null 2>&1; then
  echo "FAIL: Registry not reachable at $REGISTRY"
  echo "Run: docker compose --profile npm-registry up -d npm-registry"
  exit 1
fi
echo "  Registry is up"
echo ""

# ---------------------------------------------------------------------------
# Step 2: Publish all workspace packages
# ---------------------------------------------------------------------------
echo "--- Step 2: Publishing packages ---"

pnpm -r --filter '!./e2e' publish \
  --registry "$REGISTRY" \
  --access public \
  --no-git-checks \
  2>&1 || true
# publish returns non-zero if some packages already exist — that's fine

echo ""

# ---------------------------------------------------------------------------
# Step 3: Smoke test — npx from clean directory
# ---------------------------------------------------------------------------
echo "--- Step 3: npx @stripe/sync-engine --version ---"

cd "$TMPDIR_BASE"
mkdir test-npx && cd test-npx
npm init -y > /dev/null 2>&1

# Point @stripe scope at the local registry (npx --registry only sets default, not scoped)
echo "@stripe:registry=$REGISTRY" > .npmrc
echo "  .npmrc: $(cat .npmrc)"

if VERSION_OUTPUT=$(npx --yes "@stripe/sync-engine@$ENGINE_VERSION" --version 2>&1); then
  echo "  Version: $VERSION_OUTPUT"
  echo "  PASS: --version returned output"
else
  echo "  FAIL: npx @stripe/sync-engine --version exited with $?"
  echo "  Output: $VERSION_OUTPUT"
  exit 1
fi
echo ""

# ---------------------------------------------------------------------------
# Step 4: npx @stripe/sync-engine --help
# ---------------------------------------------------------------------------
echo "--- Step 4: npx @stripe/sync-engine --help ---"

if npx --yes "@stripe/sync-engine@$ENGINE_VERSION" --help > /dev/null 2>&1; then
  echo "  PASS: --help exits 0"
else
  echo "  FAIL: --help exited with $?"
  npx --yes "@stripe/sync-engine@$ENGINE_VERSION" --help 2>&1 || true
  exit 1
fi
echo ""

# ---------------------------------------------------------------------------
# Step 5: npx @stripe/sync-engine check (connector loading)
# ---------------------------------------------------------------------------
echo "--- Step 5: npx @stripe/sync-engine check (connector loading) ---"

PARAMS='{"source":{"type":"stripe","stripe":{"api_key":"sk_test_fake"}},"destination":{"type":"postgres","postgres":{"url":"postgresql://fake:fake@localhost:5432/fake"}}}'

CHECK_OUTPUT=$(npx --yes "@stripe/sync-engine@$ENGINE_VERSION" check --params "$PARAMS" 2>&1 || true)

# check will fail (bad credentials) but should NOT fail on "not found" (connector loading)
if echo "$CHECK_OUTPUT" | grep -qi "not found"; then
  echo "  FAIL: check output contains 'not found' — connector loading failed"
  echo "  Output: $CHECK_OUTPUT"
  exit 1
fi

echo "  PASS: connectors loaded (check failed on credentials as expected)"
echo ""

# ---------------------------------------------------------------------------
# Done
# ---------------------------------------------------------------------------
echo "=== All publish tests passed ==="
