#!/usr/bin/env bash
# Crée un projet Docker jetable, hors de tout volume persistant existant.
set -euo pipefail
cd "$(dirname "$0")"
work="$(mktemp -d)"
export LOCAL_PORT="${LOCAL_PORT:-18443}"
project="ds-test-$(date +%s)-$$"
dc() { docker compose -p "$project" -f compose.yaml "$@"; }
cleanup() {
  dc down -v --remove-orphans
  rm -rf "$work"
}
trap cleanup EXIT
dc config --quiet
dc up --build -d --wait --wait-timeout 120
for i in {1..20}; do
  if dc cp gateway:/data/caddy/pki/authorities/local/root.crt "$work/root.crt" 2>/dev/null; then break; fi
  sleep 1
done
endpoint="https://localhost:$LOCAL_PORT"
call() { curl --fail --silent --show-error --ipv4 --cacert "$work/root.crt" "$@"; }
call "$endpoint/api/country" > "$work/profile"
python3 - "$work/profile" <<'PY'
import os,sys,json
expected=os.getenv('DOCUSAVE_MARKET','CI')
assert json.load(open(sys.argv[1]))['country']['locale'].endswith('-'+expected)
PY
call -D "$work/headers" -c "$work/session" -H 'Content-Type: application/json' -H 'X-Docusave: 1' \
   --data '{"email":"test@example.org","password":"uniquement-pour-ce-test"}' "$endpoint/api/auth/register"
grep -Ei '^set-cookie: ds=' "$work/headers" | grep -iq 'secure'
grep -Ei '^set-cookie: ds=' "$work/headers" | grep -iq 'httponly'
call -b "$work/session" "$endpoint/api/mobile" | grep -q 'test@example.org'
call -b "$work/session" -H 'X-Docusave: 1' -H 'Content-Type: application/json' \
    --data '{}' "$endpoint/api/logout"
status=$(curl --silent --show-error --ipv4 --cacert "$work/root.crt" -b "$work/session" -o /dev/null -w '%{http_code}' "$endpoint/api/mobile")
test "$status" = 401
echo "HTTPS local, certificat, cookie, profil et révocation validés."
