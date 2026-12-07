#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# -lt 1 || $# -gt 2 || ! "$1" =~ ^dsh-team:[A-Za-z0-9_][A-Za-z0-9_.-]*$ || ( $# -eq 2 && "$2" != --password-stdin ) ]]; then
  printf 'Usage: bash deploy.sh dsh-team:RELEASE [--password-stdin]\n' >&2
  exit 64
fi
password_stdin=${2:-}

directory=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
cd -- "$directory"
umask 077
exec 9> .deploy.lock
flock -n 9 || { printf 'Another deployment is active.\n' >&2; exit 75; }

new_image=$1
container=${DSH_CONTAINER_NAME:-dsh-team}
project=${DSH_COMPOSE_PROJECT:-dsh-team}
attempts=${DSH_DEPLOY_MAX_ATTEMPTS:-60}
poll_seconds=${DSH_DEPLOY_POLL_SECONDS:-2}
if [[ ! "$attempts" =~ ^[1-9][0-9]*$ || ! "$poll_seconds" =~ ^[0-9]+$ ]]; then
  printf 'Deployment poll settings must be positive attempts and nonnegative seconds.\n' >&2
  exit 64
fi

compose_args=(--project-name "$project" --file "$directory/compose.yaml")
if [[ -f .env ]]; then compose_args+=(--env-file "$directory/.env"); fi
if [[ -f release.env ]]; then compose_args+=(--env-file "$directory/release.env"); fi

compose() {
  DSH_IMAGE_NAME="$selected_image" DSH_CONTAINER_NAME="$container" docker compose "${compose_args[@]}" "$@"
}

new_id=$(docker image inspect --format '{{.Id}}' "$new_image")
old_image=$(docker inspect --format '{{.Config.Image}}' "$container" 2>/dev/null || true)
old_id=$(docker inspect --format '{{.Image}}' "$container" 2>/dev/null || true)
replacement_started=false
release_temporary=''

rollback() {
  result=$?
  trap - ERR INT TERM
  set +e
  if [[ -n "$release_temporary" ]]; then rm -f -- "$release_temporary"; fi
  if [[ "$replacement_started" == true && -n "$old_image" ]]; then
    printf 'Deployment failed. Restoring the previous image.\n' >&2
    selected_image=$old_image
    current_old_id=$(docker image inspect --format '{{.Id}}' "$old_image" 2>/dev/null)
    if [[ "$current_old_id" != "$old_id" ]]; then selected_image=$old_id; fi
    if ! compose up -d --no-build --pull never --force-recreate web; then
      printf 'Previous image restart failed. Inspect the web container before retrying.\n' >&2
    fi
  fi
  if [[ "$result" -eq 0 ]]; then result=1; fi
  exit "$result"
}
trap rollback ERR INT TERM

selected_image=$new_image
replacement_started=true
compose up -d --no-build --pull never --force-recreate web

ready=false
for ((attempt = 0; attempt < attempts; attempt++)); do
  state=$(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container")
  case "$state" in
    'running healthy') ready=true; break ;;
    'exited '*|'dead '*|'running unhealthy') break ;;
  esac
  sleep "$poll_seconds"
done
if [[ "$ready" != true ]]; then
  printf 'The replacement did not become healthy.\n' >&2
  false
fi

running_id=$(docker inspect --format '{{.Image}}' "$container")
if [[ "$running_id" != "$new_id" ]]; then
  printf 'The container image changed during deployment.\n' >&2
  false
fi
if [[ "$password_stdin" == --password-stdin ]]; then
  docker exec -i "$container" node /opt/dsh/app/node_modules/@deepseek-ai/dsh/deploy/verify-deployment.js --password-stdin
else
  docker exec "$container" node /opt/dsh/app/node_modules/@deepseek-ai/dsh/deploy/verify-deployment.js
fi
running_id=$(docker inspect --format '{{.Image}}' "$container")
if [[ "$running_id" != "$new_id" ]]; then
  printf 'The container image changed during acceptance.\n' >&2
  false
fi

release_temporary=$(mktemp "$directory/.release.env.XXXXXX")
printf 'DSH_IMAGE_NAME=%s\n' "$new_image" > "$release_temporary"
mv -f -- "$release_temporary" "$directory/release.env"
release_temporary=''
replacement_started=false
trap - ERR INT TERM
printf 'Deployment accepted for %s.\n' "$new_image"

if [[ -z "$old_id" || "$old_id" == "$new_id" ]]; then exit 0; fi
if [[ "$old_image" != dsh-team:* ]]; then
  printf 'Previous reference belongs to another repository. Image cleanup skipped.\n' >&2
  exit 2
fi
if [[ -n "$(docker ps -aq --filter "ancestor=$old_id")" ]]; then
  printf 'Another container still uses the previous image. Image cleanup skipped.\n' >&2
  exit 2
fi
if [[ "$(docker image inspect --format '{{.Id}}' "$old_image")" != "$old_id" ]]; then
  printf 'The previous tag changed. Image cleanup skipped.\n' >&2
  exit 2
fi
if ! docker image rm "$old_image"; then
  printf 'Deployment succeeded. Removing the previous image reference failed.\n' >&2
  exit 2
fi
printf 'Removed previous image reference %s.\n' "$old_image"
