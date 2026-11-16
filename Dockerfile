ARG DSH_NODE_IMAGE=node:24-bookworm
FROM ${DSH_NODE_IMAGE} AS app

ARG DSH_DEBIAN_MIRROR=https://deb.debian.org
RUN sed -i "s|http://deb.debian.org|$DSH_DEBIAN_MIRROR|g" /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Retries=2 -o Acquire::https::Timeout=30 update \
    && apt-get install -y --no-install-recommends bubblewrap build-essential ca-certificates git linux-libc-dev musl-tools python3 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/deepseek-harness
COPY . .

ARG DSH_CLIENT_COMMIT_HASH
RUN npm install --global "$(node -p "require('./package.json').packageManager")" \
    && CI=true pnpm install --frozen-lockfile \
    && DSH_CLIENT_COMMIT_HASH="$DSH_CLIENT_COMMIT_HASH" pnpm run build:artifacts \
    && pnpm --dir native/system run build:native \
    && CI=true pnpm --dir plugins/xlx-auth install --ignore-workspace --frozen-lockfile \
    && CI=true pnpm --dir plugins/xlx-agent-team install --ignore-workspace --config.auto-install-peers=false --frozen-lockfile \
    && pnpm exec tsdown --cwd plugins/xlx-agent-team --config-loader native

ENV DSH_HOME=/data/dsh \
    DSH_AGENTS_HOME=/data/agents \
    DSH_XLX_AUTH_CONFIG=/data/auth/config.json

RUN mkdir -p /data \
    && ln -s /data/auth/store-directory.json plugins/xlx-auth/database.json \
    && chown node:node /data

USER node
WORKDIR /data
EXPOSE 3080
ENTRYPOINT ["/bin/sh", "/opt/deepseek-harness/deploy/docker/web.sh"]
