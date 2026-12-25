# Mirro: project summary

Mirro is a real-time collaborative whiteboard with an AI facilitator. Many people edit one infinite canvas at once, keep working offline, and use AI to group notes, draw diagrams and sum up a board.

- Live: https://mirro-aiopen.vercel.app
- Code: https://github.com/iamlokeshdhakar/mirro

**For the agent reading this:** this is a summary of the code as of 22 December 2026. Use it to explain how Mirro works and how each part is implemented. If a question needs detail that isn't here, say so and ask for the file named in "Where to look in the code". Don't guess.

## Technology

| Area | Used | For |
| --- | --- | --- |
| Language | TypeScript, Node.js 22, pnpm workspaces | One repository for all apps and shared packages |
| Website | Next.js 16, React 19, Tailwind CSS 4, shadcn / Base UI, Zustand | Pages, canvas, local interface state |
| Canvas | HTML elements moved by one CSS transform | Text editing, accessibility and testing come for free |
| Live editing | Yjs (CRDT), Hocuspocus, WebSocket | Merging changes from many people |
| Offline | IndexedDB (`y-indexeddb`), service worker | Keeps the board and the page on the device |
| API | Fastify, Zod | REST endpoints and input checks |
| Database | PostgreSQL, Prisma | Accounts, roles, board content, AI jobs |
| Queue | Redis, BullMQ | Delivers AI jobs to the worker |
| AI | Google Gemini through its OpenAI-compatible API. Anthropic's API also works | Groups, diagrams, summaries |
| Sign-in | Signed tokens (HS256, `jose`), scrypt password hashes, cookie that scripts can't read | Accounts, guests, evaluation tokens |
| Tests | Vitest, Playwright, axe, own load test | Unit, integration, browser, accessibility, load |
| Hosting | Vercel (website), Render (server and Redis), Neon (PostgreSQL), Docker | All on free plans |

## Architecture

**Main rule:** for every open board, exactly one process holds the live document. Changes from browsers, the REST API and approved AI proposals all go into that one document.

```
Browser (canvas + Yjs document + IndexedDB)
   |                                  |
   | HTTPS: pages, /api/*             | WebSocket: Yjs updates, cursors
   v                                  v
Website (Next.js) --/api/*--> API --internal--> Realtime service
                              |  \               (Hocuspocus + Yjs)
                              |   \                     |
                       job id |    \ accounts,          | updates,
                              v     \ roles, jobs       | snapshots
                            Redis    \                  v
                              |       +----------> PostgreSQL
                              v                         ^
                          AI worker ---reads board,-----+
                              |        stores result
                              v
                         AI provider
```

| Part | Does | Never does |
| --- | --- | --- |
| Website | Canvas, dashboard, offline copy | Decide on permissions |
| API | Accounts, boards, roles, evaluation endpoints, accepts AI jobs | Open a board's document itself |
| Realtime service | Holds live documents, WebSockets, cursors, saving | Talk to an AI provider |
| AI worker | Asks the model, checks the answer, stores it | Change a board |

On the live site, the API, realtime service and AI worker run in one free Render container (`apps/combined`), to avoid cost. Their code is separate, so each can run on its own.

## How the main parts are implemented

**1. A change in the browser.** It goes into the local Yjs document first. From there it goes to IndexedDB and, over WebSocket, to the realtime service. The service sends it to the other browsers and writes it to PostgreSQL. Updates are collected for up to 50 ms and stored as one row.

**2. A change through REST.** `POST /api/boards/{id}/objects` checks the token, role and body. The API then asks the realtime service to change the same live document that browsers use. It answers `201` only after the change is stored in PostgreSQL.

**3. Conflicts.** Each object is its own `Y.Map` and its text is a `Y.Text`.
- Different properties of one object: both changes stay.
- Two people typing in one note: both texts stay.
- Two people moving the same object: one position wins, the same on every screen.
- One deletes while another edits: the deletion wins.

**4. Offline.** Edits keep going into the local document. On return, both sides compare what they have (state vectors) and send only what is missing.

**5. Saving and recovery.** Content is an append-only log of Yjs updates plus snapshots. After 200 rows, a snapshot is written, read back and compared, and only then are the rows in it deleted. After a crash, the service loads the newest snapshot and the remaining rows.

**6. Roles.** Owner, editor, commenter and viewer. A token says who someone is, never what they may do. The role is read from the database for each request and connection. Viewers and commenters get a read-only WebSocket, and comments go through the API.

**7. AI.** The API stores a job in PostgreSQL, puts its id on the Redis queue and answers `202`. The worker reads the board, asks the model, and checks the answer: valid JSON, the right shape, and no invented notes or arrows. There are up to 4 attempts, each with the next model in the list. The browser shows a proposal, and the board changes only when a person presses **Apply**.

**8. Speed.** Only objects near the screen are drawn, and each object listens only to its own changes. While dragging, the shared document gets a position every 50 ms.

## Data

- **Account and board tables:** `users`, `workspaces`, `workspace_members`, `boards`, `board_members`, `board_invites`, `board_activity`
- **Board content:** `board_updates` (the log) and `board_snapshots` (full states), stored as binary Yjs data
- **AI:** `ai_jobs` with status `queued`, `processing`, `completed` or `failed`
- **Objects on a board:** `sticky`, `rect`, `ellipse`, `text`, `connector`, `frame`

## Main endpoints

| Endpoint | Does |
| --- | --- |
| `POST /api/eval/session` | Makes a test board and one token for each role |
| `GET`, `POST /api/boards/{id}/objects` | Reads or creates objects |
| `PATCH`, `DELETE /api/boards/{id}/objects/{objectId}` | Changes or deletes one object |
| `POST /api/boards/{id}/ai-jobs` | Starts an AI job: `cluster`, `diagram` or `summary` |
| `POST /api/boards/{id}/realtime-token` | Gives a 5-minute token for the WebSocket |
| `GET /api/health` | Shows whether the database and Redis answer |

## Why it was built this way

| Decision | Reason | Cost |
| --- | --- | --- |
| Yjs, not operational transformation | Merges offline work without a server that orders every change | SQL can't look inside a board |
| REST and browsers share one live document | A read right after a write is correct | One process must own each board |
| A queue for AI, not a call inside the API request | Slow answers don't block anyone and survive a restart | One more part to run |
| AI only proposes | A wrong answer can't damage a board | One more click |
| One free container | Costs nothing | Sleeps after 15 minutes, and one crash stops all three services |

## Limits and next steps

- One process holds all live boards. Splitting boards across several processes by board id is designed but **not built**.
- After sleeping, the first request takes about a minute.
- Dashboard search finds board titles, not their content.
- Tested on one machine: 100 people on 10 boards without errors. The automated tests passed: 142 unit and integration, 34 browser.
- **Not confirmed on the live site:** 100 objects created at once, and two people on one board. Real phones haven't been tried anywhere.
- The code was written with an AI assistant (Claude), as `docs/AI_USAGE.md` records.

## Where to look in the code

| Question | File |
| --- | --- |
| Document structure and object changes | `packages/crdt/src/board-doc.ts` |
| REST changes in the live document | `apps/realtime/src/board-document-service.ts` |
| WebSocket connections and roles | `apps/realtime/src/collaboration.ts` |
| Saving, snapshots, recovery | `apps/realtime/src/update-store.ts`, `packages/database/src/board-log.ts` |
| Table of role permissions | `packages/schemas/src/roles.ts` |
| REST endpoints | `apps/api/src/routes/` |
| Offline and reconnecting | `apps/web/lib/board/connection.ts`, `apps/web/public/sw.js` |
| Canvas | `apps/web/components/board/canvas.tsx`, `apps/web/lib/board/board-store.ts` |
| AI jobs, checks, prompts | `apps/worker/src/run-job.ts`, `apps/worker/src/tasks/`, `apps/worker/src/prompts/` |
| Applying an AI proposal | `apps/web/lib/board/ai-apply.ts` |
| Database schema | `packages/database/prisma/schema.prisma` |
| Everything in one container | `apps/combined/src/main.ts`, `render.yaml` |

More detail: `ARCHITECTURE.md`, `docs/WALKTHROUGH.md`, `docs/API.md` and `docs/DATA_MODEL.md` in the repository.
