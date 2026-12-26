#!/usr/bin/env bash
# Checks a freshly deployed environment answers the way it should.
#   bash scripts/smoke-test.sh https://func-x.azurewebsites.net/api https://x.azurestaticapps.net
set -uo pipefail
api="${1%/}"
site="${2%/}"
failed=0
pass() { echo "ok    $1"; }
fail() { echo "::error::$1"; failed=1; }

# The API may take a minute to start after a deployment (and the database to wake up).
code=000
for _ in $(seq 1 18); do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$api/health") || true
  [ "$code" = 200 ] && break
  sleep 10
done
[ "$code" = 200 ] && pass "API is up ($api/health)" || fail "API health returned $code"

code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$api/me")
[ "$code" = 401 ] && pass "API refuses calls without sign-in (401)" || fail "API /me without a token returned $code, expected 401"

code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$api/documents")
[ "$code" = 401 ] && pass "Invoices need sign-in (401)" || fail "API /documents without a token returned $code, expected 401"

page=$(curl -s --max-time 20 "$site/") || true
echo "$page" | grep -q '<div id="root">' && pass "Web page loads ($site)" || fail "Web page did not load"

config=$(curl -s --max-time 20 "$site/config.json") || true
echo "$config" | grep -q "\"apiBaseUrl\": \"$api\"" && pass "Web page points at this environment's API" || fail "config.json does not point at $api"

headers=$(curl -sI --max-time 20 "$site/") || true
echo "$headers" | grep -qi '^content-security-policy:' && pass "Security headers are set" || fail "Content-Security-Policy header missing"

exit $failed
