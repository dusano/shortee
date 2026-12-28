# Builds the regenerated shortee code (the artifact code-<commit> of a regeneration) into the image of the code, which
# step ⑥ of the factory (factory-preview) builds and pushes, and production runs. The build context is the folder of
# that code; this file is not part of it. The build does not use a lockfile: pnpm resolves the versions in the ranges
# of package.json at build time.

FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
# The regeneration writes a pnpm-lock.yaml into the code. It is removed: it can come from a
# different pnpm version, and it can have a package that this pnpm refuses (a package published less than
# one day ago), which stops the build.
# The build scripts of esbuild and @parcel/watcher (dev tooling) are not needed; skip them without failing.
RUN rm -f pnpm-lock.yaml && pnpm install --config.strict-dep-builds=false
RUN pnpm build && pnpm prune --prod

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# The app keeps its links in DATA_DIR. To keep them when the container is replaced, mount permanent storage there.
RUN mkdir /data && chown node:node /data
ENV DATA_DIR=/data
USER node
# The app listens on the port in PORT, and gives short URLs under APP_BASE_URL; whoever runs the image sets both.
CMD ["node", "dist/server.js"]
