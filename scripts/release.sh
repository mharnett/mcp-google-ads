#!/usr/bin/env bash
# ============================================
# release.sh  —  local npm publish fallback
# ============================================
# Builds, tests and publishes mcp-google-ads to npm from this Mac.
#
# NOT THE CANONICAL PUBLISH PATH. The canonical path is CI OIDC Trusted
# Publishing via .github/workflows/publish.yml. Use this script only as a
# non-canonical fallback (GitHub Actions is down, or a release must ship
# without a green CI run). It needs an interactive `npm login`.
#
# Since 2.0.0 the package carries no OAuth client, client secret or
# developer token, so this script reads nothing from Keychain. The
# prepublishOnly gate (scripts/check-no-embedded-client.mjs) refuses a
# package that holds one.
#
# Usage:
#   ./scripts/release.sh [--dry-run]

set -euo pipefail

DRY_RUN=0
if [[ "${1:-}" == "--dry-run" ]]; then
  DRY_RUN=1
fi

echo "==> Running npm ci..."
npm ci

echo "==> Building..."
npm run build

echo "==> Running full test suite (including portability checks)..."
# Tests must run after build -- dist/ is gitignored, and several tests
# (resilience.stdout, harness.graceful-shutdown, stdout-cleanliness)
# spawn compiled artifacts from dist/.
npm test

echo "==> Checking the package carries no OAuth client..."
node scripts/check-no-embedded-client.mjs

if [[ "${DRY_RUN}" == "1" ]]; then
  echo "==> Dry run: skipping npm publish"
  echo "    Build artifacts ready in dist/"
  echo "    To actually publish: rerun without --dry-run"
  exit 0
fi

echo "==> Publishing to npm (public)..."
# --provenance only works from CI providers with OIDC (e.g. GitHub Actions).
# Local Mac publishes can't generate provenance; omit the flag to succeed.
npm publish --access public

echo "✅ Published."
