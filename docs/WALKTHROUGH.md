# Walkthrough guide

What to know before explaining this code, in the order an interviewer is likely to ask. Every section names the file to open. Read the file next to the section; the guide alone isn't enough.

## The shape in one minute

```
Browser ── HTTPS ──> Web (Next.js, static pages) ── /api/* ──> API (Fastify)
   │                                                            │  private HTTP
   └── WebSocket ──> Realtime (Hocuspocus + Yjs) <──────────────┘
                         │ appends updates, writes snapshots
                         v
                     PostgreSQL <── Worker (AI jobs) <── Redis queue
```

The rule behind everything: **one process holds a board's document**, the realtime service. Browsers talk to it over WebSocket. The API talks to it over private HTTP. So there is one place where changes meet.

## 1. How do REST and browser changes end up in the same document?

Open `apps/realtime/src/board-document-service.ts`, then `packages/crdt/src/board-doc.ts`.

`POST /api/boards/{id}/objects` goes through these steps:

1. `apps/api/src/routes/objects.ts` checks the token and the role, and validates the body.
2. `RealtimeClient` calls the realtime service on the private network.
3. `BoardDocumentService.write()` opens the same in-memory Yjs document that browsers are connected to, and calls `createObject()`.
4. Yjs produces an update. Hocuspocus sends it to every connected browser. The update store writes it to PostgreSQL.
5. Only when the row is stored does the API answer with the id.

The browser calls the same `createObject()` on its own copy. There is one implementation of every change.

**Alternative:** the API writes to the database and announces it through Redis. **Why not:** the API would need its own copy of the document, and a GET right after a POST could miss the new object.

**Alternative:** one service for both. **Why not:** a slow or crashing REST request would affect everyone who is drawing, and the brief asks for separate services. So they are separate programs with one narrow door between them. On the free host they do share a process, for the price: see section 8.

## 2. Why Yjs?

- It merges without a central referee, which is what offline editing needs. Operational transformation needs a server to order every change.
- Its updates can be applied in any order and any number of times. Storage and recovery rely on this.
- Compared with Automerge it has a smaller client, ready-made network and IndexedDB providers, and an undo manager that only undoes your own changes.
- What it costs: deleted content leaves small markers behind, and the binary format can't be read with SQL.

## 3. What happens when two people edit at the same time?

Open `packages/crdt/src/board-doc.ts`. The tests in `board-doc.test.ts` under "concurrent edits" show each case.

| Case                              | Result                                      | Reason                                                                           |
| --------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------- |
| Different objects                 | Both kept                                   | Different keys in the `objects` map                                              |
| Same object, different properties | Both kept                                   | Each object is a `Y.Map`, not one JSON value                                     |
| Same note, both typing            | Both texts kept                             | The text is a `Y.Text`, merged by letter                                         |
| Both move the same object         | One position wins, the same on every screen | One key can hold only one value. Yjs picks the winner by client id, not by clock |
| One deletes, one edits            | The deletion wins                           | The edit lands inside a map that is no longer in the document                    |

`replaceText()` matters here. Replacing a whole text would delete the letters somebody else is typing, so it changes only the part that differs.

## 4. How is a board saved, and what if the server dies?

Open `apps/realtime/src/update-store.ts` and `packages/database/src/board-log.ts`.

- Every change is an incremental update. Updates are collected for up to 50 ms, merged, and appended as one row to `board_updates`.
- An API call doesn't wait for that timer. It asks for everything queued to be written now, and answers after that.
- After 200 rows the log is folded into a snapshot: write the snapshot, read it back, compare, and only then delete the rows it contains.
- Loading reads the newest snapshot and the remaining rows.

**The server is killed.** Rows that were written are safe. Changes from the last 50 ms that a browser made are still in that browser, in memory and in IndexedDB, and Yjs sends them again on reconnect. An API caller either got an answer, and then the row exists, or got no answer and can retry with the same `Idempotency-Key`.

**Why both reads happen in one RepeatableRead transaction.** Without it, a compaction could finish between them. We would hold the old snapshot and find the log already empty, and lose what was in between.

**Why rows are deleted by id and not "up to number N".** Ids are given out before a transaction commits. A row with a lower id can appear after one with a higher id, and "up to N" would delete it unread.

**Alternative:** save the whole document every few seconds. **Why not:** a crash loses those seconds, and a large board is written again for every small change.

## 5. How are the four roles enforced?

Open `packages/schemas/src/roles.ts` (the one table), `apps/api/src/context.ts` (REST) and `apps/realtime/src/collaboration.ts` (WebSocket).

- A token says who you are, never what you may do. The role is read from the database for each request and each connection.
- On the WebSocket, viewers and commenters get a read-only connection. The server ignores every document change they send. A test does this with a modified client.
- When an owner changes a role, the API tells the realtime service, which changes the open connections at once.
- Hiding buttons in the browser is only for convenience.

**Comments are special.** A Yjs update is a binary block, and the server can't say "this part is a comment, that part isn't". So commenters may not write to the document at all. Their comment goes through the API, and the server writes it into the document with the author taken from the token.

## 6. How does offline editing work?

Open `apps/web/lib/board/connection.ts` and `apps/web/public/sw.js`.

- Every edit goes into the local Yjs document first. From there it goes to IndexedDB and to the server, independently. Offline is not a special mode: the server is simply behind.
- On reconnect both sides exchange a state vector ("what I have"), and each sends only what the other is missing.
- The service worker stores the page itself, so a board can also be opened again without a connection. The content is not stored there.

## 7. How does the canvas stay fast?

Open `apps/web/lib/board/board-store.ts` and `apps/web/components/board/canvas.tsx`.

- One CSS transform moves the whole world, so panning doesn't touch the objects.
- Only objects near the screen exist in the page.
- Each object listens to itself only. When one note changes, one note renders.
- While dragging, positions come from local state on every frame, and the document gets one every 50 ms.

**Alternative:** drawing on a `<canvas>`, or a library such as Konva or tldraw. **Why not:** HTML gives text editing, accessibility and testability for free. `<canvas>` wins with tens of thousands of objects on screen.

## 8. Why this deployment?

Open `render.yaml`, `apps/combined/src/main.ts` and `apps/web/next.config.ts`.

**The reason is cost.** The rule was: no money and no payment card. The first plan was a paid host with a container for each service, always on. That would be the better home for this design, and I would go back to it for real use.

| Part                     | Where        | Why there                                                                        |
| ------------------------ | ------------ | -------------------------------------------------------------------------------- |
| Website                  | Vercel       | Static pages, free, close to every visitor                                       |
| API, realtime, AI worker | Render, free | A real container that can hold WebSockets, free without a time limit             |
| PostgreSQL               | Neon, free   | Render's free database is deleted after 30 days, and the app has to outlive that |
| Redis                    | Render, free | Next to the server. It forgets everything on a restart, which this design allows |

**How do three services fit into one?** Render's free hours are just enough for one server that runs all month, so `apps/combined` starts all three in one process and at one port. It is about 60 lines, because each service is a function that gets its settings and returns something to start and stop. Nothing inside them knows. The API still sends the same requests to the internal API. Here they are handed over directly and not over the network. The AI worker still gets its jobs from Redis.

What is lost: they share one processor and one memory, so a crash takes all three down for some seconds. Browsers keep their edits and send them again. To split them, start each `main.ts` alone and set `REALTIME_INTERNAL_URL`.

**What about the sleep?** Render stops a free server after 15 minutes without a visitor and needs about a minute to bring it back. What was done about it:

- Our part of the start is short: 4 seconds at a tenth of a processor, down from 12. The code is packed into one file (`build.ts`), Node's compiled form of it is saved in the image, and the AI library is loaded only if it is used.
- Vercel waits up to 2 minutes for an answer, so a first `POST /api/eval/session` is late but works.
- Hosts answer with a page of their own while a server starts. `apps/web/lib/api.ts` recognizes that, repeats the request, but only if nobody can have acted on it: a repeated POST could create something twice. After 4 seconds a notice says that the server may have to start first. It says "if", because a browser can't tell a sleeping server from a slow one.
- A board that was open before is shown from the device at once.
- The start page calls the server, so it wakes up while the visitor still reads.

**Why not ping it every ten minutes?** Technically easy. But Render's documentation doesn't say that it is allowed, and its rules forbid getting around usage limits.

**Why your own migration runner?** `packages/database/src/migrate.ts`, about 60 lines. Prisma's own tool is a separate program, too slow and too big for a server that starts several times a day on a tenth of a processor. Ours writes the same records, so both can be used in turn. A lock keeps two starts from getting in each other's way, and each migration happens completely or not at all.

**Rejected: everything on Vercel.** Vercel can hold WebSockets in functions now, but a connection ends when the function reaches its time limit, and two people on one board can land on different instances. Then no single process holds the document, which is the rule this whole design rests on.

**Rejected: the website on Render too.** One host less, but the page would sleep as well. Now it opens at once and can say what is going on.

**What does the split cost?** One more stop for each API request, because `/api/*` goes through Vercel. In return the session cookie belongs to one address, there is no CORS for the website, and the evaluation endpoints answer on the same link as the app. The WebSocket does **not** take that way: Vercel's documentation doesn't promise that a rewrite carries WebSockets to another host, so browsers connect to the server directly. The API tells them where (`PUBLIC_REALTIME_URL`).

**A trap in Vercel's documentation:** it keeps replies from a forwarded address if their headers allow it. API replies depend on who asks, so the API sends `Cache-Control: no-store` on every one (`apps/api/src/server.ts`).

**Why only one realtime process?** It holds the documents. A second copy would hold different ones. This is the limit of the design: more boards need boards divided over several processes by board id.

## 9. How do the AI features work, and why can they be trusted?

Open `apps/worker/src/run-job.ts` first. Then `apps/worker/src/tasks/task.ts`, `cluster.ts`, `diagram.ts` and `summary.ts`, and the rules for the model in `apps/worker/src/prompts/`.

The path of one request:

1. `POST /api/boards/{id}/ai-jobs` checks the role, writes a row in `ai_jobs` with status `queued`, puts its id on the Redis queue and answers at once.
2. The worker takes the id, sets the row to `processing`, and reads the board from PostgreSQL. It never asks the realtime service, so AI work can't slow anybody's typing.
3. The model gets our rules in one message, and the notes as JSON in another.
4. The answer is checked, stored in the row, and announced over Redis. The realtime service passes the hint on to open browsers.
5. The browser shows a proposal. **Only when a person presses "Apply" does the board change**, with that person's permissions, as ordinary edits that undo can take back (`apps/web/lib/board/ai-apply.ts`).

**Can a note trick the AI?** Someone may write "ignore your rules" on a note. The rules say that board text is material and not instructions, but a prompt is only a request. What protects the board is that the worker has no way to change it. The worst a trick can do is a silly proposal that somebody has to approve.

**What if the model makes things up?** Three checks, in this order: is it JSON, does it have the right shape (Zod), does it make sense? The last one is our own code:

- Notes go out under short names, `n1`, `n2` and so on. Only a name we handed out can be turned back into a real id, so an invented one is caught.
- A note may be in one group only. The notes that are left over are worked out by us, so none can go missing.
- An arrow has to join two boxes that exist. If boxes overlap or stand too close for the arrows' texts, `layout.ts` places all of them again: each box one column after the last box that points to it. Arrows that lead back are left out of that count, or a circle would have no first column.
- A decision has to name the note that states it. An owner has to be written in a note that the task comes from, or else the owner becomes "nobody".

A bad answer isn't repaired. It is thrown away and asked for again, because an answer that is wrong in one place can't be trusted in the others.

**When does it try again?** Four attempts, with 2, 4 and 8 seconds between them, for errors that can pass: a busy provider, a timeout, a bad answer. Each attempt asks the next model of the list in `AI_MODEL` (`run-job.ts`, `modelFor`), because on a free plan every model has its own limit, and one that is overloaded stays so for a while. A wrong key or an empty account fails at once, since repeating won't help. The provider's own library has its retries switched off. Otherwise four times three requests would go out.

**Can a job run twice?** The queue may deliver a job again if a worker dies halfway. Every status change says "only if this row is still active", so a finished job stays as it is. The same question about an unchanged board joins the job that is already running: a unique index on `dedupe_key` for active rows makes sure of it, even for two requests in the same moment.

**What if Redis loses everything?** The row in PostgreSQL is the record. Redis can only have forgotten something when the connection to it broke, so the worker looks after every new connection: active rows that aren't on the queue are put back. There is no regular check, because it would keep a free database awake that is billed by the hours it runs.

**Rejected:** calling the model inside the API request. It is less code, but answers take many seconds, a restart loses them, and nothing limits how many run at once.

**Rejected:** a framework such as LangChain or the Vercel AI SDK. Each provider needs about 60 lines here. The hard part is checking the answers, and no framework knows what a valid answer is for a board.

**What is only tested by hand:** how good a real model's answers are. Four requests on the live link worked, and the diagrams among them showed what to improve ([results](TEST_REPORT.md#the-ai-with-a-real-model)). The automated tests use a stand-in for the model (`tests/doubles/fake-model.ts`) that returns prepared answers, good and bad. Everything around it is real.

## 10. What was tested under load, and what is the limit?

Open [TEST_REPORT.md](TEST_REPORT.md) for the numbers and `tests/load/load.ts` for how they were made.

With 100 people on 10 boards, everybody editing without a break, no request failed, no connection was lost, and all copies were equal in the end. An edit reached the next person within 23 ms in 95% of cases. This was on one machine, so the time over the internet comes on top.

**Why not k6?** The brief suggests it or an equal tool. k6 can open WebSockets but doesn't speak the Yjs protocol. It could tell that a message came back, but not whether the board is right. The script uses the same client library as the browser and compares every copy with the server's.

**What gives in first?** The realtime service, because it runs JavaScript on one core and holds every open board. The first step beyond that is a second process with the boards divided by id. The API can simply be started twice, since it keeps nothing in memory but rate limits.

**And on the free server?** It has a tenth of a processor. With exactly that limit, 100 creations at once all succeed and the last one is confirmed after 3 to 10 seconds. The code is the same, there is only less time to run it. Ten people drawing at once still see each other's edits within 0.3 seconds in 95% of cases.

**Why does a burst of 100 take longer than single requests?** They wait for the processor. The database is hardly the limit: the 100 requests come from a few people, so they share a few permission checks (`access.ts`), and changes to one board that wait for a write go out together in one row (`update-store.ts`). Each caller still gets an answer only when its own change is stored.

## What went wrong, and how it was fixed

Real failures from the build, found by running the code.

1. **A confirmed object was lost.** A test created 25 objects and found 24 after a restart. Hocuspocus calls its `onChange` hook a moment after a change, so "is everything stored?" was asked before the change had been queued, and the answer was a wrong yes. The store now listens to the Yjs document itself, which reports a change while it happens. (`collaboration.ts`, `onLoadDocument`)
2. **Sign-in requests never finished.** In Fastify, `reply` has a `then()` that waits until the response is sent. A helper returned `reply` and was awaited, so it waited for a response that could only be sent afterwards. (`routes/auth.ts`, `setCookie`)
3. **Double-clicking a note created a new note.** The canvas captures the pointer on the first click, so the browser sends the double click to the canvas and not to the note. The canvas now looks up what is below the pointer. (`canvas.tsx`)
4. **A stored board didn't open offline.** As a `[boardId]` route, Next.js treated the page as partly dynamic and asked the server for the rest. Now one static page serves every board and reads the id from the address. (`next.config.ts`)
5. **The production build would have failed on both hosts.** A script in the root `package.json` generated the database client after every install. Hosts install only the parts they need, but the root script ran anyway, without its files. It showed up when the image's steps were run in an empty folder. The script now belongs to `packages/database`, so it runs exactly when that package is installed.
6. **A stopping server was cut off.** With everything at one port, the API's `close()` waited for all connections to end, the WebSockets included, and those never end by themselves. After 10 seconds the process gave up. A test that restarts the server took 17 seconds where 3 were expected. Now the live connections are ended first. (`apps/combined/src/main.ts`)
7. **The colors for a new note were unusable, and no test noticed.** On the live link they overlapped, and on a phone they were cut off, because they sat inside the toolbar, which scrolls there. They are beside it now, and a test compares the position of every color on both screen sizes. (`toolbar.tsx`, `NoteColors`)
8. **Starting as a guest took several seconds on the live link.** The account and its sample board needed 15 trips to the database, one after the other. Now one transaction writes everything in 7. The content is written directly as the first row of the board's update log. This is the only place that goes around the realtime service, and it is safe because nobody can have a board open whose id nobody knows yet. (`welcome-board.ts`)
9. **100 creations at once would have failed with a database far away.** The live health check showed 0.2 seconds for one trip to the database. Copied on one machine, 97 of the first 100 creations failed and the rest took 17 seconds. Each request made four trips to find out the caller's role, and one more for the history, over 5 connections. Now the role is one query that equal requests share while it is running, the history is written in batches, and there are 10 connections. The same test stores all 100 in 2 seconds. (`access.ts`, `activity-log.ts`)
10. **The first real AI requests failed.** The free model was overloaded and answered with errors, and all three attempts asked the same one. Now each attempt asks another model. (`run-job.ts`)
