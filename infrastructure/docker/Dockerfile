# Two images from one file:
#
#   docker build -f infrastructure/docker/Dockerfile .
#     All services in one process behind one port. For a host that gives a single small container.
#
#   docker build -f infrastructure/docker/Dockerfile --target services .
#     Each service on its own. The start command picks one, for example:
#     node apps/realtime/src/main.ts

FROM node:22-slim AS services
# Prisma's tools need OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN npm install --global pnpm@10.28.0
WORKDIR /app
# Dependencies first, so a change in a service alone reuses this layer. The packages come along
# whole, because installing also generates the database client from packages/database/prisma.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages packages
COPY apps/api/package.json apps/api/
COPY apps/realtime/package.json apps/realtime/
COPY apps/worker/package.json apps/worker/
COPY apps/combined/package.json apps/combined/
RUN pnpm install --frozen-lockfile --filter "@mirro/combined..."
COPY apps/api apps/api
COPY apps/realtime apps/realtime
COPY apps/worker apps/worker
COPY apps/combined apps/combined
RUN pnpm --filter @mirro/combined build
ENV NODE_ENV=production
USER node
CMD ["node", "apps/api/src/main.ts"]

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
RUN chown node:node /app
USER node
COPY --from=services --chown=node:node /app/apps/combined/dist ./
# Load the code once, so that Node keeps the compiled form. A sleeping server wakes up faster.
ENV NODE_COMPILE_CACHE=/app/.cache
RUN node main.js --load-only
# Browsers connect to the address the container has on the internet. Render puts it into
# RENDER_EXTERNAL_HOSTNAME. Anywhere else, set PUBLIC_REALTIME_URL.
CMD ["sh", "-c", "PUBLIC_REALTIME_URL=${PUBLIC_REALTIME_URL:-${RENDER_EXTERNAL_HOSTNAME:+wss://$RENDER_EXTERNAL_HOSTNAME/collab}} exec node main.js"]
