# The office's server: one Node process with the rooms, the API and the AI's work.
# Built from the repository's root, by Fly (fly.toml) or by hand:
#   docker build -f apps/server/Dockerfile -t commonplace-server .
ARG NODE_IMAGE=node:22-slim

FROM ${NODE_IMAGE} AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app
# What to install, before the code: a change in the code then fetches nothing again.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter "@office/server..."
COPY packages/shared packages/shared
COPY apps/server apps/server
RUN pnpm --filter @office/server build && pnpm --filter @office/server --prod deploy /office

FROM ${NODE_IMAGE}
ENV NODE_ENV=production PORT=8080
WORKDIR /office
COPY --from=build /office/node_modules node_modules
COPY --from=build /office/package.json ./
COPY --from=build /app/apps/server/dist dist
USER node
EXPOSE 8080
CMD ["node", "dist/index.js"]
