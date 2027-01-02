FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS deps

WORKDIR /app
RUN npm install --global --no-fund --no-audit pnpm@12.31.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/crypto/package.json packages/crypto/
COPY packages/network/package.json packages/network/
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@ghostbags/network..."

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e

ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="ghostbags-network" \
      org.opencontainers.image.description="Ghost Bags network services: verifier node, relayer, indexer and later services, picked by ROLE" \
      org.opencontainers.image.source="https://github.com/ghostbags/protocol" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080

WORKDIR /app
COPY --from=deps /app ./
COPY lib lib
COPY packages/crypto/src packages/crypto/src
COPY packages/network/src packages/network/src
COPY --chmod=0755 packages/network/docker-entrypoint.sh /usr/local/bin/ghostbags-network

RUN mkdir -p /data /locks && chown node:node /data /locks
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["/usr/local/bin/ghostbags-network"]
