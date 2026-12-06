# syntax=docker/dockerfile:1.7

ARG NODE_IMAGE=node:24.9.0-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV CI=true
RUN --mount=type=cache,id=npm-global,target=/root/.npm \
    npm install -g pnpm@12.3.4 --no-fund --no-audit
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./

FROM base AS deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store \
    --config.confirmModulesPurge=false

FROM deps AS build
COPY . .
RUN pnpm build

FROM deps AS prod-deps
# The prepare script requires svelte-kit, which pruning removes.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm prune --prod --ignore-scripts --store-dir=/pnpm/store \
    --config.confirmModulesPurge=false

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
RUN groupadd -r app && useradd -r -g app -d /app app \
    && mkdir -p /app/data/uploads && chown -R app:app /app
WORKDIR /app
# Root ownership avoids copying read-only build and dependency layers to change owners.
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY package.json ./
COPY drizzle ./drizzle
COPY scripts/migrate.mjs scripts/consistency-check.mjs scripts/start.mjs \
     scripts/delete-user.mjs scripts/db-ssl.mjs scripts/test-database.mjs ./scripts/
USER app
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 CMD \
    node -e "fetch('http://127.0.0.1:3000/health?ready=1').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "scripts/start.mjs"]
