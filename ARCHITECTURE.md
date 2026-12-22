# Architecture

How Mirro is built and why. [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md) explains the same design file by file, [docs/DATA_MODEL.md](docs/DATA_MODEL.md) the database, [docs/API.md](docs/API.md) the endpoints.

**The idea in one sentence:** for every open board, exactly one process holds the live document, and every change, whether from a browser, the REST API or an approved AI proposal, goes into that document.

## 1. Overview

```mermaid
flowchart LR
  subgraph browser [Browser]
    ui[Canvas] <--> doc[(Yjs document)]
    doc <--> idb[(IndexedDB)]
  end
  subgraph services [Services]
    api[API<br/>Fastify]
    rt[Realtime<br/>Hocuspocus + Yjs]
    worker[AI worker]
  end
  web[Website<br/>Next.js]
  pg[(PostgreSQL)]
  redis[(Redis)]
  llm[AI provider]

  browser -- pages --> web
  browser -- "/api/*" --> web
  web -- forwards --> api
  doc <-- "WebSocket: Yjs updates, presence" --> rt
  api -- "internal HTTP: read or change a board" --> rt
  api -- "accounts, boards, AI jobs" --> pg
  rt -- "updates, snapshots" --> pg
  api -- "job id" --> redis
  redis -- "job id" --> worker
  worker -- "reads the board, stores the result" --> pg
  worker --> llm
  worker -- "job finished" --> redis
  redis -- "job finished" --> rt
```

## 2. What each service does

| Service      | Code            | Does                                                                                     | Never does                                    |
| ------------ | --------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------- |
| Website      | `apps/web`      | Pages, canvas, local copy of the board, offline mode                                     | Invent its own sync, or decide on permissions |
| API          | `apps/api`      | Accounts, workspaces, boards, roles, evaluation endpoints, accepting AI jobs             | Open a board's document                       |
| Realtime     | `apps/realtime` | Holds the documents, WebSockets, presence, saving, snapshots                             | Accounts, or talk to an AI provider           |
| AI worker    | `apps/worker`   | Takes AI jobs, asks the model, checks the answer, stores it                              | Change a board                                |
| Shared parts | `packages/*`    | Document operations (`crdt`), shapes and roles (`schemas`), `database`, `auth`, `config` | Know about a service                          |

**Why separate services?** They fail and grow in different ways. The realtime service is one long-lived process full of state. The API keeps nothing and can run in any number of copies. AI requests take many seconds and depend on somebody else's server. Split up, a slow model can't hold up typing, and a restart of the API disconnects nobody.

**Alternative: one server for everything.** Simpler to run, and right for a smaller product. Rejected because the parts that people notice most, drawing together, would share the fate of the least reliable part. On the free host the three do share one process, because of the price. The code stays split: see [12](#12-deployment).

## 3. The way of a change

**From a browser.** The canvas changes the local document. Yjs turns that into a small binary update. It goes to IndexedDB and to the realtime service, independently. The service applies it to its document, sends it to the other browsers, and appends it to the log in PostgreSQL within 50 ms.

**From the REST API.**

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant R as Realtime
  participant P as PostgreSQL
  participant B as Browsers
  C->>A: POST /api/boards/{id}/objects
  A->>P: token's user, role on this board
  A->>R: internal request, with who is asking
  R->>R: createObject() on the live document
  R-->>B: Yjs update
  R->>P: append the update
  P-->>R: stored
  R-->>A: id
  A-->>C: 201 { "id": ... }
```

**Why both end up in the same document.** `BoardDocumentService` opens the document that the browsers are connected to, not a copy. It calls the same functions from `packages/crdt` that the browser calls on its own copy. So a `GET` sees what was drawn a moment ago, and a created object reaches open browsers by the normal way. The API answers only after the row is stored: a `201` is a promise that survives a crash.

**Alternative: the API writes to the database and tells the realtime service through Redis.** Rejected: two writers for one document, and a `GET` right after a `POST` could miss the object.

## 4. The document

One Yjs document for each board (`packages/crdt/src/board-doc.ts`):

```
meta      Y.Map   { title }
objects   Y.Map   id -> Y.Map { type, x, y, w, h, z,
                                text: Y.Text, style: Y.Map, metadata: Y.Map,
                                createdAt, updatedAt, createdBy }
comments  Y.Map   id -> { text, author, objectId, resolved, ... }
```

- **Each object is its own map.** One person moves a note while another recolors it: both changes stay.
- **Text is a `Y.Text`.** Two people typing in one note are merged letter by letter.
- **Order is a number, `z`, with the id to break ties.** A shared list would be the textbook way, but bringing a note to the front would be a delete and an insert, and two people doing it at once would leave the note in the list twice.
- **Connectors store the ids of the objects they join.** Their position is worked out when it is read, so moving a box moves its lines without writing them.

**Why Yjs?** It merges without a referee, which offline editing needs. Its updates can arrive twice or in any order. It comes with network, IndexedDB and undo parts that are used widely. **Alternatives:** operational transformation needs a server that orders every change, so long offline work is hard. Automerge has a friendlier data model and a full history, but a bigger client, and fewer ready parts for the network.

What happens in each kind of conflict is a table in the [walkthrough](docs/WALKTHROUGH.md#3-what-happens-when-two-people-edit-at-the-same-time).

## 5. The life of a live connection

1. The page asks the API for a **realtime token**. It lasts 5 minutes and only opens WebSockets.
2. It connects to `/collab`. The token goes in the first message, never in the address, where logs would keep it.
3. The service checks the address of the website (`Origin`), the token, and the role in the database. Viewers and commenters get a read-only connection.
4. Both sides send a **state vector**, a short list of what they have. Each answers with exactly what the other is missing.
5. From then on, updates travel in both directions as they happen. Presence (name, cursor, selection) uses the same connection, but is never stored. The server fills in the name, so nobody can pretend to be someone else.
6. When the connection breaks, the browser tries again after 0.5 seconds, then doubles the wait up to 15 seconds, with some chance in it, so that not everyone returns at once. Then step 1 starts again.

If a role changes meanwhile, the API tells the service, and the open connections change at once.

## 6. Offline

Offline is not a mode. Every edit goes into the local document first, and the server is one of two places that receive it. If it is away, it is simply behind.

- **IndexedDB** keeps the document, unsent edits included. It survives a reload and a crash of the browser.
- **A service worker** keeps the page itself, so a stored board opens without a connection.
- **On return**, step 4 above sends what each side is missing. There is no list of waiting operations that could be applied twice.
- **Signing out** deletes the copies, so the next person at the computer finds nothing.

The top bar always shows one of: Synced, Saving, Reconnecting, Offline.

## 7. Saving and recovery

PostgreSQL holds an append-only log of updates and compacted snapshots.

- **Saving:** updates are collected for up to 50 ms and merged into one row. An API call doesn't wait for the timer.
- **Snapshot:** after 200 rows. Write the full state, commit, **read it back and compare**, and only then delete the rows that are in it. Rows are deleted by their ids, not "up to number N", because a row with a lower number can become visible later than one with a higher number.
- **Loading:** the newest snapshot plus all rows still in the log, both read in one transaction that sees one moment in time.
- **A crash between snapshot and deletion** leaves both. That does no harm, because Yjs skips changes it already has.
- **A damaged row** is skipped, logged and kept. It doesn't take the board down.

**Alternative: store objects as rows.** Easy to query, but merging needs the history that Yjs keeps. **Alternative: write the whole document every few seconds.** Loses those seconds in a crash, and writes a big board again for every small change.

## 8. Database

Eleven tables: accounts and roles are normal relational data, and content is the log and its snapshots. Tables, keys, indexes and the reasons are in [docs/DATA_MODEL.md](docs/DATA_MODEL.md).

## 9. AI jobs

```mermaid
stateDiagram-v2
  [*] --> queued: the API stores the row, then puts its id on the queue
  queued --> processing: a worker takes it
  processing --> completed: the answer passed every check
  processing --> queued: an error that can pass, up to 3 attempts
  processing --> failed: a lasting error, or the third attempt
  completed --> [*]
  failed --> [*]
```

1. The API checks the role and the hourly limit, stores a row and answers `202` at once.
2. The worker reads the board from PostgreSQL, never from the realtime service.
3. The model gets our rules in one message and the board's text as data in another.
4. The answer has to be JSON, have the right shape, and make sense for this board: no invented ids, no edge without two boxes, no owner that no note names.
5. The browser shows a proposal. **Only a person's click changes the board**, with that person's rights, as ordinary objects that undo can remove.

The row in PostgreSQL is the record, and Redis only delivers. If Redis forgets everything, the worker puts unfinished rows back. The same question about an unchanged board joins the job that is already running, which a unique index guarantees.

**Alternative: call the model inside the API request.** Less code, but a restart loses the answer, and nothing limits how many run at once.

The provider is a setting: anything that speaks OpenAI's or Anthropic's API. `AI_MODEL` can name several models. Each new attempt asks the next one, because every model has limits and busy moments of its own. Without one, requests fail with a clear message. Nothing is ever made up.

## 10. Who may do what

| Action                                        | Owner | Editor | Commenter | Viewer |
| --------------------------------------------- | ----- | ------ | --------- | ------ |
| See the board                                 | yes   | yes    | yes       | yes    |
| Comment                                       | yes   | yes    | yes       |        |
| Create, change and delete objects             | yes   | yes    |           |        |
| Use the AI facilitator                        | yes   | yes    |           |        |
| Members, share links, archive, delete a board | yes   |        |           |        |

- The table is code, in one place (`packages/schemas/src/roles.ts`), read by the API, the realtime service and the user interface.
- **A token says who you are, never what you may do.** The role comes from the database with each request, so a change counts at once.
- A role on the board wins over the one from its workspace, also when it is lower.
- Tokens are signed (HS256) and expire. Browsers keep theirs in a cookie that scripts can't read. Passwords are stored as scrypt hashes.
- Changes that rely on the cookie must come from our own website, which stops forged requests from others.

**Alternative: write the role into the token.** Saves a query, but someone who was removed could go on until the token expires.

**Comments go through the API** even for editors. A Yjs update is a binary block, and the server can't tell a comment from an edit in it. So commenters get a read-only connection, and the server writes their comment with the author from the token.

## 11. Evaluation endpoints

`POST /api/eval/session` makes a workspace, a board and four ordinary users, and signs the same kind of token that a normal sign-in gets. There is no separate path for evaluation: the tokens pass through the same checks, and the objects through the same document service. The route exists only with `ENABLE_EVAL_API=true`, which the deployment sets. Details and examples: [docs/EVALUATION.md](docs/EVALUATION.md).

## 12. Deployment

```mermaid
flowchart LR
  b[Browser] -- https --> v[Vercel: website]
  v -- "/api/*" --> r
  b -- wss --> r
  subgraph r [Render: one free container, one port]
    a2[API] --- r2[Realtime] --- w2[AI worker]
  end
  r --> n[(Neon: PostgreSQL)]
  r --> k[(Render: Redis)]
```

The limit was: no money and no payment card. That allows one small container, so `apps/combined` starts the three services in one process. They still use the same doors: the API talks to the realtime service's internal API, and the worker gets its jobs from the queue. On a paid host, each starts from its own `main.ts`, and the same Dockerfile builds that image.

The container sleeps after 15 minutes without a visitor and needs about a minute to wake up. What Mirro does about that, and why each host was chosen, is in the [walkthrough](docs/WALKTHROUGH.md#8-why-this-deployment). The steps are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

**Alternative: a container for each service on a paid host.** The better home for this design, and the first plan. Rejected for the price.

## 13. Scaling

Measured numbers are in [docs/TEST_REPORT.md](docs/TEST_REPORT.md). In short: 100 people on 10 boards with separate services on one 4-core machine, without an error. On a tenth of a processor, ten people work without trouble, and 100 creations in one moment take 3 to 10 seconds.

What to do as it grows, in this order:

1. **Split the process** into its three services. This needs no change in the code.
2. **More copies of the API and the worker.** Neither keeps anything that another copy would need, apart from the counters of the rate limit, which would move to Redis.
3. **More realtime processes, with boards divided by id.** A board must always go to the same process. This part isn't built. **Alternative:** every process holds every board and they exchange updates over Redis, which Hocuspocus has an extension for. It is less work, but each process then pays for all boards.

What keeps one process small: a board leaves memory a minute after its last use, updates are merged before they are stored, and the log is folded into snapshots.

In the browser, only objects near the screen exist in the page, and each one listens only to itself.

## 14. When something fails

| What fails                       | What people see                                                                                   | How it comes back                                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **The realtime service crashes** | "Reconnecting". They go on editing. API calls that change a board get `503`, never a false `201`. | It starts, loads snapshot and log, and every browser sends what the server is missing. A test kills the process and checks every object |
| PostgreSQL                       | Drawing goes on for open boards. API calls get an error, because nothing can be promised.         | Updates wait in memory and are written with growing pauses. Boards with unsaved changes stay in memory                                  |
| Redis                            | AI requests get "try again" (`503`). Everything else works.                                       | Jobs that were waiting are put back on the queue                                                                                        |
| The AI provider                  | The request fails with the reason. The board isn't touched.                                       | Three more attempts for errors that can pass, each with the next model                                                                  |
| The AI worker, in the middle     | The request stays in work a little longer                                                         | The queue gives it to a worker again, at most a few times, then it fails with a message                                                 |
| The network of one person        | "Offline". They go on editing.                                                                    | Section 6                                                                                                                               |
| An answer to a `POST` gets lost  | The caller doesn't know if it worked                                                              | The same request with the same `Idempotency-Key` returns the same object                                                                |
| The container sleeps             | A notice that the server has to start first, or the stored copy of the board                      | Requests are repeated by themselves, if nobody can have acted on them                                                                   |

## 15. What was given up for what

| Decision                                  | Won                                       | Paid with                                                                          |
| ----------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------- |
| One process owns a document               | One order of events, simple reasoning     | A board is limited to one processor. More processes need boards divided among them |
| An API answer waits for the database      | A `201` survives a crash                  | Some milliseconds on each change                                                   |
| Content as Yjs updates, not rows          | Merging, offline, small writes            | SQL can't look inside a board. Search finds titles only                            |
| HTML elements, not one drawn picture      | Text editing, accessibility, testing      | Tens of thousands of objects on one screen would be too slow                       |
| AI only proposes                          | A wrong or tricked answer changes nothing | One more click                                                                     |
| Roles are read on every request           | A change counts at once                   | One small query each time                                                          |
| Everything in one free container          | It costs nothing                          | Sleep, a shared processor, and one crash stops all three services                  |
| The last writer of the same property wins | Every screen shows the same               | When two people drag the same note, one of the two positions is lost               |
