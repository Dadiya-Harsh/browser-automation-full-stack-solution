#!/bin/sh
# Writes the runtime login config the SPA reads from window.__PORTAL_CONFIG__.
# Values are escaped for a JS string literal; control characters are dropped.
set -eu

CONFIG_FILE=/usr/share/nginx/html/config.js

js_escape() {
  printf '%s' "$1" | tr -d '\000-\037' | sed -e 's/\([\\"]\)/\\\1/g'
}

username="${PORTAL_USERNAME:-}"
password="${PORTAL_PASSWORD:-}"

if [ -z "$username" ] || [ -z "$password" ]; then
  echo "portal-config: PORTAL_USERNAME or PORTAL_PASSWORD is empty; login will always fail" >&2
fi

printf 'window.__PORTAL_CONFIG__ = {username: "%s", password: "%s"};\n' \
  "$(js_escape "$username")" "$(js_escape "$password")" > "$CONFIG_FILE"
