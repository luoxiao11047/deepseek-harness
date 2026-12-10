---
kind: upgrade-guide
description: Docker deployments must configure their own public origin instead of relying on the previous site-specific default.
---

# Configure the Docker public origin

English | [中文](guide.zh.md)

## Change

The Docker configuration and deployment verifier use `https://example.com/dsh/` as a neutral example. Installations relying on the previous site-specific default must supply their public URL and trusted host. Explicit deployment settings retain their values.

## Migration

1. Set `DSH_WEB_PUBLIC_URL` and `DSH_WEB_TRUSTED_HOST` in the deployment `.env`, using [the example file](../../../../deploy/docker/.env.example) as a starting point. The URL ends in `/`; the trusted host includes the public port when it is not the protocol's default.
2. Preserve the existing account database and state volume. Configure the reverse proxy to preserve Host, Origin and WebSocket headers and strip the configured path prefix.
3. Run the [deployment verification](../../../../deploy/docker/README.md) against your configured origin and confirm that password login and the authenticated WebSocket pass before removing a previous image.
