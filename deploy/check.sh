#!/usr/bin/env bash
# Post-deploy smoke check: HTTPS, SPA, API through the proxy, WebSocket upgrade, OAuth metadata,
# and the /hello intro page (spec 025).
#   ./deploy/check.sh https://dadeul.3-35-10-20.sslip.io
#   ./deploy/check.sh http://localhost:8080           (local run; skips the HTTPS checks)
# Set REQUIRE_OAUTH=1 once spec 013 ships to fail (not warn) on missing /.well-known documents.
set -u
base="${1:?usage: check.sh <origin>}"
base="${base%/}"
fail=0
ok()   { printf '  ok    %s\n' "$1"; }
warn() { printf '  warn  %s\n' "$1"; }
bad()  { printf '  FAIL  %s\n' "$1"; fail=1; }
status() { curl -sS -o /dev/null -w '%{http_code}' --max-time 15 "$@" 2>/dev/null || echo 000; }

echo "dadeul staging check: $base"

if [[ "$base" == https://* ]]; then
  if curl -sS -o /dev/null --max-time 15 "$base/"; then ok "TLS certificate is valid"; else bad "TLS handshake or certificate"; fi
  host="${base#https://}"
  redirect=$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 15 "http://$host/" || true)
  [[ "$redirect" == 30[18]\ https://* ]] && ok "HTTP redirects to HTTPS" || bad "HTTP -> HTTPS redirect (got: $redirect)"
  hsts=$(curl -sSI --max-time 15 "$base/" | tr -d '\r' | grep -i '^strict-transport-security' || true)
  [[ -n "$hsts" ]] && ok "HSTS header" || bad "HSTS header missing"
else
  warn "not HTTPS: TLS checks skipped"
fi

[[ $(status "$base/") == 200 ]] && ok "web app at /" || bad "web app at /"
[[ $(status "$base/rooms/some-room") == 200 ]] && ok "SPA fallback for deep links" || bad "SPA fallback for /rooms/:id"

health=$(curl -sS --max-time 15 "$base/api/health" 2>/dev/null || true)
[[ $(status "$base/api/health") == 200 ]] && ok "API health via /api ($health)" || bad "API health at /api/health"
[[ $(status "$base/api/auth/me") == 401 ]] && ok "API auth guard answers 401 without a session" || bad "GET /api/auth/me should be 401"
[[ $(status "$base/api/auth/public-options") == 200 ]] && ok "public sign-in options" || bad "GET /api/auth/public-options should be 200"

# Spec 035: the public /r/{reply_ref} link serves the SPA confirmation screen, while the API
# lives under /api/r/*. Sensitive paths carry Referrer-Policy: no-referrer at the first hop.
[[ $(status "$base/r/some-ref") == 200 ]] && ok "SPA reply confirmation route at /r/*" || bad "GET /r/some-ref should be 200 SPA"
[[ $(status "$base/api/r/some-ref") == 401 ]] && ok "reply API under /api/r/*" || bad "GET /api/r/some-ref should be 401"
[[ $(status "$base/llms.txt?token=x") == 400 ]] && ok "llms.txt rejects query strings" || bad "GET /llms.txt?token=x should be 400"
for sensitive in "/r/some-ref" "/api/r/some-ref" "/join?token=invalid" "/llms.txt"; do
  ref=$(curl -sS -D - -o /dev/null --max-time 15 "$base$sensitive" 2>/dev/null | tr -d '\r' | grep -i '^referrer-policy:' | head -1 || true)
  lower_ref=$(printf '%s' "$ref" | tr '[:upper:]' '[:lower:]')
  [[ "$lower_ref" == *no-referrer* ]] && ok "no-referrer on $sensitive" || bad "no-referrer missing on $sensitive (got: $ref)"
done

# socket.io handshake over the proxy, then a real WebSocket upgrade (101).
poll=$(curl -sS --max-time 15 "$base/api/socket.io/?EIO=4&transport=polling" 2>/dev/null || true)
[[ "$poll" == 0\{*\"sid\"* ]] && ok "socket.io handshake at /api/socket.io" || bad "socket.io handshake (got: ${poll:0:80})"
ws_code=$(curl -sS -o /dev/null -w '%{http_code}' --http1.1 --max-time 5 \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
  -H 'Sec-WebSocket-Key: ZGFkZXVsLWNoZWNrLWtleQ==' -H "Origin: $base" \
  "$base/api/socket.io/?EIO=4&transport=websocket" 2>/dev/null)
[[ "$ws_code" == 101* ]] && ok "WebSocket upgrade (101)" || bad "WebSocket upgrade (got: $ws_code)"

for doc in oauth-protected-resource oauth-authorization-server; do
  code=$(curl -sS -o /dev/null -w '%{http_code} %{content_type}' --max-time 15 "$base/.well-known/$doc" 2>/dev/null)
  if [[ "$code" == 200\ application/json* ]]; then
    ok "/.well-known/$doc"
  elif [[ "${REQUIRE_OAUTH:-0}" == 1 ]]; then
    bad "/.well-known/$doc (HTTP $code)"
  elif [[ "$code" == *text/html* ]]; then
    bad "/.well-known/$doc is served by the SPA, not proxied to the server"
  else
    warn "/.well-known/$doc is HTTP $code (reaches the server; OAuth from spec 013 not shipped yet)"
  fi
done

# Intro page and pre-signup (spec 025) come from the hello container, not the SPA.
hello=$(curl -fsS --max-time 15 "$base/hello" 2>/dev/null) || hello=
[[ "$hello" == *'src="/hello/assets/hello.js"'* && "$hello" == *'<form id="signup"'*'id="consent"'*'</form>'* ]] && ok "/hello intro page" || bad "/hello intro page"
hstatus=$(curl -sS --max-time 15 "$base/hello/api/status" 2>/dev/null || true)
[[ "$hstatus" == \{\"open\":* ]] && ok "/hello/api/status (${hstatus:0:40})" || bad "/hello/api/status (got: ${hstatus:0:80})"
[[ $(status -X POST -H 'Content-Type: application/json' -H 'Origin: https://evil.example' --data '{}' "$base/hello/api/signup") =~ ^(403|503)$ ]] \
  && ok "/hello/api/signup refuses a foreign origin" || bad "/hello/api/signup should refuse a foreign origin"

if [[ $fail == 0 ]]; then echo "all checks passed"; else echo "some checks failed"; fi
exit $fail
