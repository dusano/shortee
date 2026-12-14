# Builds the regenerated shortee code (the folder code/ of a render) into the image that Cloud Run runs.
# The build context is that folder; this file is not part of it. The regenerated code has no lockfile, so
# pnpm resolves the newest versions in the ranges of package.json at build time.

FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json ./
# The build scripts of esbuild and @parcel/watcher (dev tooling) are not needed; skip them without failing.
RUN pnpm install --config.strict-dep-builds=false
COPY . .
RUN pnpm build && pnpm prune --prod

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
# Cloud Run sets PORT (8080); the app reads it.
CMD ["node", "dist/server.js"]
