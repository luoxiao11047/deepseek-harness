# Docker deployment

English | [中文](README.zh.md)

This directory packages a locally built Linux release with the SQLite password authentication plugin. The image builds independently from a Debian base layer, runs as `10001:10001`, and persists data in `/var/lib/dsh-team-docker`.

Prepare the project's Linux release archive locally and run the packaging script with Node.js 24.22.3 or later.

```powershell
./deploy/docker/build.ps1 -PackageArchive ./dist/deploy/dsh-team-linux-x64.tar.gz
```

The script checks TypeScript against the built dependency declarations, builds the authentication plugin, and packages the application, Linux Node runtime, deployment files, and plugin into a new Docker build context. Windows bsdtar uses gzip level 1. After verifying archive integrity, the script publishes `*-context.tar.gz` and prints its SHA-256. Upload that file, extract it into a separate build directory on the server, and build the image.

```sh
docker build -t dsh-team:password-RELEASE .
```

For the first deployment, prepare the state directory for user `10001:10001` and start the container with Compose. Open the public Web page, obtain the private installation code and initialize the `admin` password as described in the [authentication instructions](auth/README.md). The account database is created at `/var/lib/dsh-team-docker/auth/accounts.sqlite`; its directory uses mode `0700` and the file uses `0600`.

Place `compose.yaml` and `deploy.sh` in `/opt/dsh-team`. Production configuration can reside in `.env` in the same directory. Start the first instance with the desired image; omit `--env-file .env` when that file does not exist.

```sh
cd /opt/dsh-team
DSH_IMAGE_NAME=dsh-team:password-RELEASE docker compose --project-name dsh-team --file compose.yaml --env-file .env up -d --no-build --pull never web
```

Complete browser initialization before running the deployment script for full acceptance. After each successful deployment, `release.env` records the current image. Subsequent releases use the same script.

```sh
cd /opt/dsh-team
bash deploy.sh dsh-team:password-RELEASE
```

To verify an actual password login during this release, read the password without echo and pass it through standard input.

```sh
read -rs -p 'Admin password: ' deployment_password
printf '\n'
printf '%s' "$deployment_password" | bash deploy.sh dsh-team:password-RELEASE --password-stdin
unset deployment_password
```

The health check accepts the locked initialization page as ready for setup. Full deployment verification refuses an uninitialized administrator and asks you to finish setup in the browser before retrying. Once initialized, normal verification uses a temporary session to check the page and WebSocket. `--password-stdin` also verifies that the supplied account password can log in. The password passes only through standard input.

The script holds an exclusive deployment lock, waits for the new container to pass its health check, and runs the image's complete verification, including the login entry, authenticated page, and WebSocket. If verification fails, it restores the previous image and retains that image and the release record. After successful verification, it atomically updates `release.env` and removes the `dsh-team` image tag used by the previous container. If another container still references the image or the tag has changed, it retains the image and returns status `2`; the new release keeps running.

The container serves on `127.0.0.1:3080` by default, with `https://example.com/dsh/` as its public entry. The proxy must preserve `Host`, `Origin`, and WebSocket upgrade headers, forward the `/dsh/` path, and remove that prefix. The authentication plugin derives Cookie `Path=/dsh/` from the public URL; the proxy must preserve this Path.

Copy [`.env.example`](.env.example) to a private `.env` and set your own `DSH_WEB_PUBLIC_URL` and `DSH_WEB_TRUSTED_HOST` before deployment. Environment variables or `.env` can also set `DSH_WEB_HOST_PORT` and `DSH_STATE_DIR`. Load the release record when rebuilding the service manually with Compose.

```sh
docker compose --env-file .env --env-file release.env up -d --no-build web
```

If `.env` does not exist, omit `--env-file .env`. The deployment script defaults both the container and project names to `dsh-team`; process environment variables `DSH_CONTAINER_NAME` and `DSH_COMPOSE_PROJECT` can override them.
