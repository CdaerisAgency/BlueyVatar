# One image for web, delivery, indexer, and the migration runner. Each Fly
# app sets its own command in fly/*.toml.
FROM node:22-slim AS build
RUN corepack enable
WORKDIR /app
# The public site origin is baked into prerendered pages (canonical links, Open Graph URLs, robots.txt).
# Staging passes --build-arg PUBLIC_URL=https://staging.blueyvatar.com; production passes nothing and
# gets the default in apps/web/lib/site.ts. Build stage only, so it never reaches the runtime image (#419).
ARG PUBLIC_URL
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm lex:build \
 && pnpm -r build

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app /app
USER node
# Overridden per app by [experimental] cmd in fly/*.toml.
CMD ["node", "apps/delivery/dist/server.js"]
