# Deploy dsh with Docker

English | [中文](README.zh.md)

Build and start the `dsh` Compose project from the repository root on a Linux server. The image builds Web and both XLX plugins from the checkout. Compose mounts the host directory `/data/deepseek-harness` at `/data` for upgrades and backups.

## First start

```sh
sudo install -d -m 0750 -o 1000 -g 1000 /data/deepseek-harness
sudo install -d -m 0700 -o 1000 -g 1000 /data/deepseek-harness/auth
sudo sh -c 'umask 077; set -C; openssl rand -base64 24 > /data/deepseek-harness/auth/bootstrap-password'
sudo chown 1000:1000 /data/deepseek-harness/auth/bootstrap-password
export DSH_CLIENT_COMMIT_HASH="$(git rev-parse HEAD)"
docker compose up -d --build
docker compose logs -f web
```

By default, the Web app and `/authorization/` are available on the Docker host at `127.0.0.1:3080`. The initial administrator is `admin`, and its bootstrap password is in `auth/bootstrap-password` on the host. Change the password under User permissions after signing in. Upgrades reuse the existing account database.

For public access, place a trusted certificate chain and private key in the mounted directory and grant UID 1000 read access. Set `DSH_BIND_ADDRESS` to the host listener address and configure `DSH_WEB_TRUSTED_HOST` and `DSH_WEB_PUBLIC_URL` for the browser address. Point `DSH_WEB_TLS_CERT` and `DSH_WEB_TLS_KEY` to the certificate and key inside the container. Use `/authorization/` for the authorization center and `/mcp` on the same HTTPS origin for the MCP resource.

## Data and upgrades

| Host subdirectory | Contents |
| --- | --- |
| `dsh/` | Sessions, attachments, credentials, settings, the Web profile, and installed plugin metadata and dependencies |
| `auth/` | Accounts, roles, grants, SQLite files, and OAuth client registrations |
| `agents/` | User skills |
| `workspaces/` | User workspace files |

Stop the container and back up these directories before upgrading. From the new checkout, set `export DSH_CLIENT_COMMIT_HASH="$(git rev-parse HEAD)"` and run `docker compose up -d --build` with the same host mount. Plugins installed in the Web profile remain under `dsh/profiles/web/`. The launcher installs the bundled XLX plugins from `/opt/deepseek-harness/plugins` when starting Web.

To install another plugin, run `docker compose exec web pnpm --dir /opt/deepseek-harness dsh plugin --profile web add <package-name>`. Keep local plugin sources in the mounted directory or build them into the image. Reinstall Windows plugin dependencies inside the Linux container.

Save the optional Doris store directory configuration as `auth/store-directory.json` on the host. The image links this file to the plugin's configuration path. The plugin reads it at startup and resolves `passwordRef` through DSH credentials. Use `dsh/.env` for environment secrets or manage model credentials in Web settings.

After restarting, MCP clients must authorize again to obtain fresh access tokens. The SQLite databases retain accounts, grants, and client registrations.
