#!/bin/sh
set -eu

set -- $(hostname -i)
if [ "$#" -ne 1 ]; then
  printf 'Expected one address for the Docker container.\n' >&2
  exit 1
fi

umask 077
log=/data/web-startup.log
if [ -L "$log" ]; then
  printf 'Startup log must be a regular file in the state directory.\n' >&2
  exit 1
fi
if [ -e "$log" ]; then
  test -f "$log"
  chmod 0600 "$log"
fi

exec node /opt/dsh/app/node_modules/@deepseek-ai/dsh/lib/bin.js --profile web \
  --patch /opt/dsh/password.overlay.yml \
  --host "$1" --port 3080 \
  --public-url "$DSH_WEB_PUBLIC_URL" \
  --trusted-host "$DSH_WEB_TRUSTED_HOST" \
  --no-open > "$log" 2>&1
