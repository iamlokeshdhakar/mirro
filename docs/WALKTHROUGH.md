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

**Alternative:** API and realtime in one process. **Why not:** it is simpler, and I would do it for a smaller product. But a slow or crashing REST request would then affect everyone who is drawing, and the brief asks for separate services.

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

## 8. Why Vercel and Railway together?

Open `.railway/railway.ts` and `apps/web/next.config.ts`.

The website is static pages, and Vercel is made for those. The realtime service is the opposite: one process that has to keep running, keep its connections open and keep live documents in memory.

**Rejected: everything on Vercel.** Vercel can hold WebSockets in functions now, but it doesn't suit this design:

- A connection ends when the function reaches its time limit, which is minutes on the free plan. Everyone would reconnect again and again.
- Two people on the same board can land on different instances. Then no single process holds the document, which is the rule this whole design rests on.

It would work with a different realtime service: every instance would exchange updates over Redis, and the database would decide the order. Hocuspocus has an extension for the first half. The browser, the API's routes and the update log would stay as they are.

**Rejected: everything on Railway.** This would work and be simpler to set up. The website would lose Vercel's network, so pages would load from Singapore for everyone.

**What does the split cost?** Two hosts to set up, and one more stop for each API request, because `/api/*` goes through Vercel. In return the session cookie belongs to one address, there is no CORS for the website, and the evaluation endpoints answer on the same link as the app. The WebSocket does **not** take that way: Vercel's documentation doesn't promise that a rewrite carries WebSockets to another host, so browsers connect to Railway directly. The API tells them where (`PUBLIC_REALTIME_URL`).

**Two traps in the hosts' documentation:**

- Vercel keeps replies from a forwarded address if their headers allow it. API replies depend on who asks, so the API sends `Cache-Control: no-store` on every one (`apps/api/src/server.ts`).
- Railway's older `railway.json` files stop being read on 1 January 2027, while the app has to stay up until the end of that month. That is why the setup is in `.railway/railway.ts`.

**Why only one realtime process?** It holds the documents. A second copy would hold different ones. This is the limit of the design: more boards need boards divided over several processes by board id.

## What went wrong, and how it was fixed

Real failures from the build, found by running the code.

1. **A confirmed object was lost.** A test created 25 objects and found 24 after a restart. Hocuspocus calls its `onChange` hook a moment after a change, so "is everything stored?" was asked before the change had been queued, and the answer was a wrong yes. The store now listens to the Yjs document itself, which reports a change while it happens. (`collaboration.ts`, `onLoadDocument`)
2. **Sign-in requests never finished.** In Fastify, `reply` has a `then()` that waits until the response is sent. A helper returned `reply` and was awaited, so it waited for a response that could only be sent afterwards. (`routes/auth.ts`, `setCookie`)
3. **Double-clicking a note created a new note.** The canvas captures the pointer on the first click, so the browser sends the double click to the canvas and not to the note. The canvas now looks up what is below the pointer. (`canvas.tsx`)
4. **A stored board didn't open offline.** As a `[boardId]` route, Next.js treated the page as partly dynamic and asked the server for the rest. Now one static page serves every board and reads the id from the address. (`next.config.ts`)
5. **The production build would have failed on both hosts.** A script in the root `package.json` generated the database client after every install. Hosts install only the parts they need, but the root script ran anyway, without its files. It showed up when the image's steps were run in an empty folder. The script now belongs to `packages/database`, so it runs exactly when that package is installed.
