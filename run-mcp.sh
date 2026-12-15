#!/bin/bash
# Wrapper to launch Google Ads MCP with ALL credentials from Keychain.
# Never put tokens, client IDs, or secrets in this file — it is tracked in git.
#
# Shared Keychain helper (drak-ops): resolves through the installed package
# location, not a vendored copy — see drak_ops.keychain.keychain_shell_helper_path().
# The first python3 on PATH may lack drak_ops: a project venv (VS Code's Python
# activation) puts its own first, and the helper path came back empty. Try each
# candidate until one imports drak_ops; DRAK_OPS_PYTHONS replaces the list (tests).
DRAK_OPS_PYTHONS="${DRAK_OPS_PYTHONS:-python3 /usr/local/bin/python3 /opt/homebrew/bin/python3}"
HELPER=""
for PY in $DRAK_OPS_PYTHONS; do
  HELPER="$("$PY" -c 'from drak_ops.keychain import keychain_shell_helper_path as p; print(p())' 2>/dev/null || true)"
  [ -n "$HELPER" ] && [ -r "$HELPER" ] && break
  HELPER=""
done
if [ -z "$HELPER" ]; then
  echo "[FATAL] drak_ops helper import failed (tried: $DRAK_OPS_PYTHONS)." >&2
  echo "  A project venv may be active: run 'deactivate' before starting Claude, then /mcp reconnect." >&2
  exit 1
fi
source "$HELPER"

# Optional: Google sunset developer tokens on 2026-09-09 and the server sends the
# header only when one is set. Exported only when the item still exists.
GOOGLE_ADS_DEVELOPER_TOKEN=$(keychain_get "GOOGLE_ADS_DEVELOPER_TOKEN" "google-ads-mcp" 2>/dev/null)
if [ -n "$GOOGLE_ADS_DEVELOPER_TOKEN" ]; then export GOOGLE_ADS_DEVELOPER_TOKEN; else unset GOOGLE_ADS_DEVELOPER_TOKEN; fi
export GOOGLE_ADS_CLIENT_ID=$(keychain_get "GOOGLE_ADS_CLIENT_ID" "google-ads-mcp" 2>/dev/null)
export GOOGLE_ADS_CLIENT_SECRET=$(keychain_get "GOOGLE_ADS_CLIENT_SECRET" "google-ads-mcp" 2>/dev/null)
# Write and read-only branches select a different Keychain ITEM, and an item is
# (service, account) — not account alone. The write credential is
# the automation service account, a STANDARD-role user on the agency
# MCC that is deliberately NOT the human admin login; its token was already
# stored under its own service name, so both halves vary here.
if [ "$GOOGLE_ADS_MCP_WRITE" = "true" ]; then
  GOOGLE_ADS_REFRESH_TOKEN_SERVICE=GOOGLE_ADS_REFRESH_TOKEN_AUTOMATION
  GOOGLE_ADS_REFRESH_TOKEN_ACCOUNT=google-ads-automation
else
  GOOGLE_ADS_REFRESH_TOKEN_SERVICE=GOOGLE_ADS_REFRESH_TOKEN
  GOOGLE_ADS_REFRESH_TOKEN_ACCOUNT=google-ads-ro-drak
fi
# The item's names only, never the token: the server's auth-error hint
# (src/authHint.ts) names the item it was given.
export GOOGLE_ADS_REFRESH_TOKEN_SERVICE GOOGLE_ADS_REFRESH_TOKEN_ACCOUNT
export GOOGLE_ADS_REFRESH_TOKEN=$(keychain_get "$GOOGLE_ADS_REFRESH_TOKEN_SERVICE" "$GOOGLE_ADS_REFRESH_TOKEN_ACCOUNT" 2>/dev/null)

# Optional: post each confirm_large_change override to #drak-ops via the drak
# bot (see src/overrideLog.ts). The SLACK_WEBHOOK_DRAK_AUTOMATION webhook DMs
# Mark, so it is deliberately not used. Empty token -> file log only, never fatal.
export GOOGLE_ADS_MCP_OVERRIDE_WEBHOOK_URL=""
export GOOGLE_ADS_MCP_OVERRIDE_SLACK_TOKEN=$(keychain_get "drak-slack-bot-token" "mark" 2>/dev/null)
export GOOGLE_ADS_MCP_OVERRIDE_SLACK_CHANNEL="C0B281CGPJQ"  # #drak-ops

# Fail fast if any required Keychain lookup returned empty.
# The developer token and per-client tokens are deliberately NOT listed: they are optional, and a
# missing one must degrade to "that client is unreachable", never break every
# other client's session.
for var in GOOGLE_ADS_CLIENT_ID GOOGLE_ADS_CLIENT_SECRET GOOGLE_ADS_REFRESH_TOKEN; do
  if [ -z "${!var}" ]; then
    echo "[FATAL] $var is empty — Keychain lookup failed." >&2
    echo "  Fix: security add-generic-password -U -a google-ads-mcp -s $var -w 'YOUR_VALUE'" >&2
    exit 1
  fi
done

# The request log (src/requestLog.ts) names the caller DRAK_JOB, else the script
# name, which here is the generic index.js. quality-control's unregistered-writer
# alert allowlists (lib, caller), so name the MCP. Always set, not a default: a
# session started by a job with its own DRAK_JOB still writes through the MCP.
export DRAK_JOB="google-ads-mcp"

exec node /Users/mark/claude-code/mcps/mcp-google-ads/dist/index.js
