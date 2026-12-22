# Mirro

A real-time collaborative whiteboard with an AI facilitator. Many people edit one infinite canvas at once and keep working offline. The AI facilitator (notes into groups, text into diagrams, boards into summaries) is being built.

**Not deployed yet.** The live link will be here.

## Feature status

Only what works and has been tested counts as done.

| Feature                                                                | Status                                                                                                 |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Evaluation API: session, create, read, update and delete objects       | Done, tested with 100 creations at once                                                                |
| REST and browser changes meet in one document                          | Done                                                                                                   |
| Live cursors, selections and presence                                  | Done                                                                                                   |
| Offline editing that merges when back online                           | Done, also across a reload while offline                                                               |
| Changes survive a crash of the realtime service                        | Done, tested by killing the process                                                                    |
| Notes, shapes, text, frames, connectors, undo and redo, copy and paste | Done                                                                                                   |
| Accounts, guests, workspaces, dashboard, invitations                   | Done                                                                                                   |
| Owner, editor, commenter and viewer roles, checked on the server       | Done                                                                                                   |
| Comments                                                               | Done                                                                                                   |
| AI clustering, diagrams and summaries                                  | **In progress.** The panel and the queue exist, the worker that answers doesn't. Requests stay queued. |
| Landing page                                                           | **Placeholder**                                                                                        |
| Phones and tablets                                                     | **Not tested**                                                                                         |
| Load test with measured limits                                         | **Not run**                                                                                            |
| Deployment                                                             | Files and [steps](docs/DEPLOYMENT.md) ready, not deployed                                              |

## Try it

- **As a guest:** choose "Continue as a guest" on the sign-in page. You get your own sample board.
- **With an account:** register with any address. No mail is sent.
- **As an evaluator:** `POST /api/eval/session` returns a board and one token per role. Send a token as `Authorization: Bearer <token>`, or open the board in a browser with it:

  ```
  /board/<board_id>#token=<owner_token>
  ```

## Built with

TypeScript throughout. Next.js for the website, Fastify for the API, Yjs with Hocuspocus for live documents, PostgreSQL with Prisma for storage, Redis with BullMQ for the job queue. Tests run with Vitest and Playwright.

```
apps/web         website: canvas, dashboard, sign-in
apps/api         REST API and evaluation endpoints
apps/realtime    WebSocket service that holds the live documents
apps/worker      AI jobs (in progress)
packages/        shared: document, schemas, database, tokens, configuration
tests/           integration and browser tests, check of a live deployment
```

## Run it locally

You need Node 22.18 or newer, pnpm 10 (`corepack enable`), and Docker.

```bash
pnpm install
cp .env.example .env         # then set AUTH_SECRET and INTERNAL_API_SECRET (openssl rand -hex 32)
docker compose up -d         # PostgreSQL and Redis
pnpm db:migrate
pnpm dev                     # http://localhost:3000
```

[.env.example](.env.example) explains every variable.

## Test it

```bash
pnpm typecheck && pnpm lint
pnpm test:unit
pnpm test:integration        # real PostgreSQL and Redis, database mirro_test
pnpm test:e2e                # needs `pnpm dev` or a deployment, and `pnpm --filter @mirro/tests exec playwright install chromium`
pnpm check:live <address>    # the evaluator's steps against a running copy
```

The integration tests need their own database once:

```bash
DATABASE_URL=postgresql://mirro:mirro@localhost:5432/mirro_test pnpm db:migrate
```

## Read on

- [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md): how it works, why it was built this way, and what was rejected
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): Vercel and Railway, step by step
- [docs/AI_USAGE.md](docs/AI_USAGE.md): what AI wrote and what the author decided
