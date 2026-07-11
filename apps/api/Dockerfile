# SavdoOS API image — Fastify + BullMQ workers in one process (see apps/api/src/index.ts).
# Build context is the REPO ROOT: docker build -f apps/api/Dockerfile .
# Bun runs TypeScript directly; there is no build/transpile step.
FROM oven/bun:1.3.14 AS deps

WORKDIR /app

# Manifests only, for layer caching. Every workspace manifest must be present or
# --frozen-lockfile fails resolving the workspace graph.
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/mobile/package.json apps/mobile/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
COPY tools/simulator/package.json tools/simulator/

RUN bun install --frozen-lockfile --production

FROM oven/bun:1.3.14

WORKDIR /app
ENV NODE_ENV=production

# The whole deps tree: bun isolated installs put a content store at node_modules/.bun
# plus per-workspace node_modules of symlinks — copying root node_modules alone breaks
# resolution.
COPY --from=deps /app /app
COPY tsconfig.base.json ./
COPY apps/api/tsconfig.json apps/api/
COPY apps/api/src apps/api/src
COPY packages/db/src packages/db/src
COPY packages/db/drizzle packages/db/drizzle
COPY packages/shared/src packages/shared/src

# The api package's `start` script expects --env-file=../../.env; in a container env
# comes from compose, so run the entrypoint directly.
CMD ["bun", "apps/api/src/index.ts"]
