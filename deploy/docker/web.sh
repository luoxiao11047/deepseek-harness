#!/bin/sh
set -eu
umask 077

root=/opt/deepseek-harness
mkdir -p "$DSH_HOME" "$DSH_AGENTS_HOME" /data/auth /data/workspaces
if [ ! -f "$DSH_XLX_AUTH_CONFIG" ]; then
  cp "$root/deploy/docker/auth.example.json" "$DSH_XLX_AUTH_CONFIG"
fi

# The Web profile binds to a specific interface inside the container.
set -- web --host "$(hostname -i | awk '{ print $1 }')" --port 3080 --no-open "$@"
if [ -n "${DSH_WEB_TRUSTED_HOST:-}" ]; then
  set -- "$@" --trusted-host "$DSH_WEB_TRUSTED_HOST"
fi
if [ -n "${DSH_WEB_PUBLIC_URL:-}" ]; then
  set -- "$@" --public-url "$DSH_WEB_PUBLIC_URL"
fi
if [ -n "${DSH_WEB_TLS_CERT:-}${DSH_WEB_TLS_KEY:-}" ]; then
  set -- "$@" --tls-cert "${DSH_WEB_TLS_CERT:?Set DSH_WEB_TLS_CERT}" --tls-key "${DSH_WEB_TLS_KEY:?Set DSH_WEB_TLS_KEY}"
fi

export TSX_TSCONFIG_PATH="$root/tsconfig.json"
exec node --import "$root/node_modules/tsx/dist/esm/index.mjs" "$root/scripts/dsh-source.ts" "$@"
