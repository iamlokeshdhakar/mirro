# One image for the API, the realtime service and the AI worker. The start command picks which
# one runs, for example: node apps/api/src/main.ts
FROM node:22-slim

# Prisma's migration engine needs OpenSSL.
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
RUN pnpm install --frozen-lockfile --filter "@mirro/api..." --filter "@mirro/realtime..." --filter "@mirro/worker..."

COPY apps/api apps/api
COPY apps/realtime apps/realtime
COPY apps/worker apps/worker

# No build step: Node 22 runs the TypeScript files directly.
ENV NODE_ENV=production
USER node
CMD ["node", "apps/api/src/main.ts"]
