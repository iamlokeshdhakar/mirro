# Mirro

A real-time collaborative whiteboard with an AI facilitator. Many people edit one infinite canvas at once, keep working offline, and let the AI group notes, draw diagrams and summarize the board.

> Work in progress. This file is completed at the end of the build.

## Run it locally

You need Node 22.18 or newer, pnpm 10 (`corepack enable`), and Docker.

```bash
pnpm install
cp .env.example .env         # then set AUTH_SECRET and INTERNAL_API_SECRET (openssl rand -hex 32)
docker compose up -d         # PostgreSQL and Redis
pnpm db:migrate
pnpm dev                     # http://localhost:3000
```

## Test it

```bash
pnpm typecheck && pnpm lint
pnpm test:unit
pnpm test:integration        # real PostgreSQL and Redis, database mirro_test
pnpm test:e2e                # needs `pnpm dev` or a deployment, and `pnpm --filter @mirro/tests exec playwright install chromium`
```

The integration tests need their own database once:

```bash
DATABASE_URL=postgresql://mirro:mirro@localhost:5432/mirro_test pnpm db:migrate
```

[ARCHITECTURE.md](ARCHITECTURE.md) and [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md) explain how it works and why.
