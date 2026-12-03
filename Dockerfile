# syntax=docker/dockerfile:1
# Pin this tag to an independently verified digest in your deployment pipeline.
FROM node:24.22.2-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/server/package.json packages/server/package.json
COPY packages/web/package.json packages/web/package.json
RUN npm ci --ignore-scripts && npm rebuild sharp
COPY tsconfig.json ./
COPY shared ./shared
COPY packages ./packages
COPY scripts ./scripts
COPY public ./public
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:24.22.2-bookworm-slim AS runtime
LABEL org.opencontainers.image.title="Novel Agent" \
      org.opencontainers.image.version="0.0.5a" \
      org.opencontainers.image.source="https://github.com/wuxinTLH/novel-agent"
# Only these deployment modes are supported. local binds container loopback only.
ARG CoreModel=server
RUN case "$CoreModel" in local|server) ;; *) echo "CoreModel must be local or server" >&2; exit 1 ;; esac
ENV CoreModel=${CoreModel} NODE_ENV=production PORT=3001 DATA_DIR=/app/data
WORKDIR /app
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/packages/server/package.json ./packages/server/package.json
COPY --from=build /app/packages/web/package.json ./packages/web/package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/data /app/.data-managed-backups && chown node:node /app/data /app/.data-managed-backups
USER node
EXPOSE 3001
VOLUME ["/app/data"]
# Control-plane liveness includes first-start Init; not authenticated business readiness.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ["node", "build/packages/server/src/core/healthcheck.js"]
CMD ["node", "build/packages/server/src/supervisor.js"]
