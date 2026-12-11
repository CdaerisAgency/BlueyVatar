# One image for web, delivery, indexer, and the migration runner. Each Fly
# app sets its own command in fly/*.toml.
FROM node:22-slim AS build
RUN corepack enable
WORKDIR /app
# Manifests first, so the dependency layer is reused until a manifest or the lockfile changes.
# Add a COPY line here when a workspace package is added.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/avatar/package.json packages/avatar/
COPY packages/core/package.json packages/core/
COPY packages/hovercards/package.json packages/hovercards/
COPY apps/delivery/package.json apps/delivery/
COPY apps/indexer/package.json apps/indexer/
COPY apps/indexer/live-stack/package.json apps/indexer/live-stack/
COPY apps/web/package.json apps/web/
COPY tools/lexicon/package.json tools/lexicon/
COPY tools/loadtest/package.json tools/loadtest/
COPY tools/migrate/package.json tools/migrate/
COPY tools/smoke/package.json tools/smoke/
RUN pnpm install --frozen-lockfile
COPY . .
# The public site origin is baked into prerendered pages (canonical links, Open Graph URLs, robots.txt).
# Staging passes --build-arg PUBLIC_URL=https://staging.blueyvatar.com; production passes nothing and
# gets the default in apps/web/lib/site.ts. Build stage only, so it never reaches the runtime image (#419).
ARG PUBLIC_URL
RUN pnpm lex:build \
 && pnpm build
# The runtime image keeps production dependencies only. Build tools (tsc, vitest, playwright, esbuild) stay out.
RUN CI=true pnpm install --frozen-lockfile --prod

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app /app
USER node
# Overridden per app by [experimental] cmd in fly/*.toml.
CMD ["node", "apps/delivery/dist/server.js"]
