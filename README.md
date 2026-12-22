# Mirro

A real-time collaborative whiteboard with an AI facilitator. Many people edit one infinite canvas at once and keep working offline. The AI facilitator turns notes into groups, text into diagrams and boards into summaries. It only proposes, and a person decides.

**Live:** [mirro-aiopen.vercel.app](https://mirro-aiopen.vercel.app). If nobody used it for a while, the first request takes about a minute.

![A retrospective on a Mirro board, with the cursors of two other people](docs/images/board.jpg)

- **Together:** everyone's changes, cursors and selections are live. Two people can type in the same note.
- **Without a connection:** a board stays on the device, and offline changes merge on return.
- **All the pieces:** notes, rectangles, ellipses, text, connectors that stay attached, and frames, on a canvas without an edge.
- **AI that asks first:** it groups notes, draws diagrams from a description and sums up a board. Nothing changes until someone presses Apply.
- **Four roles:** owner, editor, commenter and viewer, checked by the server on every change.

| Dashboard                               | AI facilitator                                   | On a phone (simulated)          |
| --------------------------------------- | ------------------------------------------------ | ------------------------------- |
| ![Dashboard](docs/images/dashboard.jpg) | ![AI panel on a board](docs/images/ai-panel.jpg) | ![Phone](docs/images/phone.jpg) |

## Feature status

Only what works and has been tested counts as done.

| Feature                                                                | Status                                                                                                                                                              |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Evaluation API: session, create, read, update and delete objects       | Done, tested with 100 creations at once                                                                                                                             |
| REST and browser changes meet in one document                          | Done                                                                                                                                                                |
| Live cursors, selections and presence                                  | Done                                                                                                                                                                |
| Offline editing that merges when back online                           | Done, also across a reload while offline                                                                                                                            |
| Changes survive a crash of the realtime service                        | Done, tested by killing the process                                                                                                                                 |
| Notes, shapes, text, frames, connectors, undo and redo, copy and paste | Done                                                                                                                                                                |
| Accounts, guests, workspaces, dashboard, invitations                   | Done                                                                                                                                                                |
| Owner, editor, commenter and viewer roles, checked on the server       | Done                                                                                                                                                                |
| Comments                                                               | Done                                                                                                                                                                |
| AI clustering, diagrams and summaries                                  | Done. With a real model on the live link, 4 of 4 requests worked: [what came back](docs/TEST_REPORT.md#the-ai-with-a-real-model). A free plan can still be too busy |
| Landing page with a demo of the sync                                   | Done                                                                                                                                                                |
| Phones and tablets                                                     | Tested in a simulated phone. **Not tried on a real one**                                                                                                            |
| Waking up a server that slept                                          | Done, tested with stand-ins for the host's answers                                                                                                                  |
| Load: 100 people on 10 boards, 1,000 objects on one                    | Done on one machine, without errors: [numbers](docs/TEST_REPORT.md)                                                                                                 |
| Deployment on free plans                                               | Live since 22 December 2026. [What was checked there](docs/TEST_REPORT.md#on-the-live-link), and [how to repeat it](docs/DEPLOYMENT.md)                             |

### Known limits

- The free server sleeps after 15 minutes without a visitor. The first request then takes about a minute.
- It has a tenth of a processor. 100 objects created at the same moment are all stored after 3 to 10 seconds.
- One process holds all live boards. Dividing boards over several processes is designed but [not built](ARCHITECTURE.md#13-scaling).
- The AI's text can be wrong or too coarse. It is only a proposal until somebody applies it.
- When two people drag the same object at once, one of the two positions wins, the same on every screen.
- No mail is sent: no address check, no password reset. Invitations are links to pass on.
- The search on the dashboard finds titles, not what is on a board.

## Try it

No test password is needed, because each way in gives you your own board:

- **As a guest:** choose "Continue as a guest" on the sign-in page. You get a sample board. To see it with four hands, press **Share**, make a link, and open it in a private window.
- **With an account:** register with any address. No mail is sent.
- **As an evaluator:** `POST /api/eval/session` returns a board and one token for each role. The tokens are the test logins. Send one as `Authorization: Bearer <token>`, or open the board in a browser with it:

  ```
  /board/<board_id>#token=<owner_token>
  ```

  All calls with examples: [docs/EVALUATION.md](docs/EVALUATION.md).

## Built with

TypeScript throughout. Next.js, React and Tailwind for the website, Fastify for the API, Yjs with Hocuspocus for live documents, PostgreSQL with Prisma for storage, Redis with BullMQ for the job queue. Tests run with Vitest and Playwright.

**How it fits together:** for every open board, one process holds the live document. Browsers change it over WebSocket, and the REST API changes the same one. Every change is stored as a small update in PostgreSQL before the API confirms it. AI jobs run on the side and only make proposals. The full picture is in [ARCHITECTURE.md](ARCHITECTURE.md).

```
apps/web         website: canvas, dashboard, sign-in
apps/api         REST API and evaluation endpoints
apps/realtime    WebSocket service that holds the live documents
apps/worker      AI jobs: prompts, model providers, checks of the answers
apps/combined    the three services above in one process, for a small free host
packages/        shared: document, schemas, database, tokens, configuration
tests/           integration and browser tests, check of a live deployment
```

## Run it locally

You need Node 22.18 or newer, pnpm 10 (`corepack enable`), and Docker.

```bash
pnpm install
cp .env.example .env         # then set AUTH_SECRET and INTERNAL_API_SECRET (openssl rand -hex 32)
docker compose up -d         # PostgreSQL and Redis
pnpm db:migrate              # creates the tables, and later adds what is new
pnpm dev                     # http://localhost:3000
```

[.env.example](.env.example) explains every variable.

## Test it

```bash
pnpm typecheck && pnpm lint
pnpm test:unit
pnpm test:integration        # real PostgreSQL and Redis, database mirro_test
pnpm test:e2e                # needs `pnpm dev` or a deployment, and `pnpm --filter @mirro/tests exec playwright install chromium`
FAKE_MODEL_PORT=4999 pnpm test:e2e ai.spec   # AI in the browser: see the top of tests/e2e/ai.spec.ts
pnpm test:load               # needs a running copy, takes about a minute
pnpm check:live <address>    # the evaluator's steps against a running copy
```

The integration tests need their own database once:

```bash
DATABASE_URL=postgresql://mirro:mirro@localhost:5432/mirro_test pnpm db:migrate
```

## Read on

- [ARCHITECTURE.md](ARCHITECTURE.md): the parts, the way of a change, saving, failures and trade-offs
- [docs/API.md](docs/API.md) and [docs/EVALUATION.md](docs/EVALUATION.md): every endpoint, and the evaluation contract
- [docs/DATA_MODEL.md](docs/DATA_MODEL.md): tables, indexes and why
- [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md): how it works, why it was built this way, and what was rejected
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): the free deployment on Vercel, Render and Neon, step by step
- [docs/TEST_REPORT.md](docs/TEST_REPORT.md): what was tested, with the numbers
- [docs/AI_USAGE.md](docs/AI_USAGE.md): what AI wrote and what the author decided
