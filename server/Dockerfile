# 多阶段构建独立后端容器（node:22-alpine，DATA §41.1）

FROM node:22-alpine AS base
ARG NPM_REGISTRY=https://registry.npmjs.org
ENV npm_config_registry=$NPM_REGISTRY pnpm_config_registry=$NPM_REGISTRY
RUN corepack enable && corepack prepare pnpm@12.18.0 --activate
WORKDIR /app

FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json ./server/package.json
RUN pnpm install --frozen-lockfile --registry=$NPM_REGISTRY --config.strict-dep-builds=false --config.manage-package-manager-versions=false --filter @gravityslice/server...
COPY tsconfig.json ./
COPY src ./src
COPY server ./server
RUN pnpm --filter @gravityslice/server build

FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json ./server/package.json
RUN pnpm install --prod --frozen-lockfile --registry=$NPM_REGISTRY --config.strict-dep-builds=false --config.manage-package-manager-versions=false --filter @gravityslice/server...

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/server/node_modules ./server/node_modules
COPY --from=builder /app/server/package.json ./server/package.json
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/server/migrations ./server/migrations
EXPOSE 8787
CMD ["sh", "-c", "node server/dist/migrate.mjs && exec node server/dist/index.mjs"]
