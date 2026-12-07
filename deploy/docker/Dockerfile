ARG DSH_BASE_IMAGE=debian:trixie-slim
FROM ${DSH_BASE_IMAGE}

LABEL org.opencontainers.image.title="DeepSeek Harness Web with password authentication"

USER 0:0
ARG DSH_INSTALL_OS_PACKAGES=0
RUN if [ "${DSH_INSTALL_OS_PACKAGES}" = 1 ]; then \
      apt-get update && \
      apt-get install -y --no-install-recommends ca-certificates git zlib1g fontconfig fonts-dejavu-core libx11-6 libxext6 libxrender1 libxinerama1 libxrandr2 libxi6 libsm6 libglib2.0-0t64 libdbus-1-3 libcups2t64 && \
      rm -rf /var/lib/apt/lists/*; \
    fi

COPY app/ /opt/dsh/app/
COPY linux-node/ /opt/dsh/linux-node/
COPY revision.txt /opt/dsh/revision.txt
COPY addon/ /opt/dsh/app/node_modules/@deepseek-ai/dsh/deploy/
COPY password.overlay.yml /opt/dsh/password.overlay.yml
COPY container-entrypoint.sh /usr/local/bin/dsh-container-entrypoint

ENV PATH="/opt/dsh/linux-node/bin:${PATH}"
ENV NARB_DISABLE_NATIVE_CACHE=1
RUN test "$(node --version)" = v24.22.3 && \
    test -s /opt/dsh/revision.txt && \
    node /opt/dsh/app/node_modules/@deepseek-ai/dsh/lib/bin.js --version

WORKDIR /data
USER 10001:10001
EXPOSE 3080
HEALTHCHECK --interval=10s --timeout=20s --start-period=90s --retries=3 \
  CMD ["node", "/opt/dsh/app/node_modules/@deepseek-ai/dsh/deploy/verify-deployment.js", "--healthcheck"]
ENTRYPOINT ["/bin/sh", "/usr/local/bin/dsh-container-entrypoint"]
CMD []
