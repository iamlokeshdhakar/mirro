# Test report

Only results of runs that took place. Last updated 22 December 2026.

**Not run yet:** on the live link, two people at once, the evaluation endpoints, waking up from sleep, and the version made after the AI results below. Anywhere: `prisma migrate deploy`, and real phones or tablets.

## Automated tests

| Command                 | What it covers                                                                                                                                                                                                 | Result        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `pnpm test:unit`        | validation, roles, document operations, snapshots, tokens, AI answers, layout                                                                                                                                  | 78 of 78 pass |
| `pnpm test:integration` | evaluation API, live sync, offline merge, a killed process, accounts, AI jobs, the packed server on an empty database                                                                                          | 64 of 64 pass |
| `pnpm test:e2e`         | 34 journeys in Chromium: two people live, all object types, the bars and colors, offline, dashboard, roles, AI, a simulated phone, accessibility rules, a server that wakes up. Run against the packed server. | 34 of 34 pass |
| `pnpm check:live`       | the evaluator's steps from the outside, against the services started like in production, on one machine                                                                                                        | pass          |

In the AI tests, the model is a stand-in that returns prepared answers (`tests/doubles/fake-model.ts`). Everything around it is real.

## On the live link

Tried by hand with one browser on a desktop, at `mirro-aiopen.vercel.app`, on 22 December 2026. The website ran on Vercel and the server on Render's free plan, both from the `main` branch.

**Between 9:23 and 9:27 IST:**

| Step                                                      | Seen                                                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Start page and its demo, `/api/health`                    | open, database and Redis both answer                                                        |
| Continue as a guest                                       | works, but took longer than 4 s                                                             |
| Make a board                                              | opens and says "Synced"                                                                     |
| Frame, rectangle, ellipse, note, text, connector          | all six drawn with their tools                                                              |
| Type, move, resize                                        | works, and the connector follows a moved note                                               |
| Delete, undo, redo                                        | works                                                                                       |
| Read the board through the REST API, then reload the page | all six objects are there, with the right values                                            |
| Group notes with the AI                                   | the request went through the queue and came back with "isn't set up", because no key is set |
| Colors for a new note                                     | **broken:** they overlapped                                                                 |

**Between 9:47 and 9:52 IST**, with the fixes for the colors and the guest start, and with an AI key:

| Step                                                                | Seen                                                                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Continue as a guest                                                 | the sample board opens, without the notice that appears after 4 s         |
| Colors for a new note                                               | all eight side by side                                                    |
| `databaseMs` in `/api/health`                                       | 1,406 on a new connection, then 213: the database is far from the server  |
| Group notes, `gemini-3.5-flash`                                     | **failed** after three attempts: "The AI provider is busy"                |
| Summarize, a minute later                                           | **failed** after about 35 s: "The AI provider can't be reached right now" |
| Draw a diagram (frontend, gateway, auth, PostgreSQL, Redis, worker) | **failed** after about 15 s with the same message                         |

The provider accepted the key and knew the model, or the messages would have been others. The board was not changed by any of the three. The next version asks several models in turn.

**Between 10:15 and 10:25 IST**, with that version. At 10:20 the database moved from the United States to Singapore, next to the server:

| Step                                                                       | Before the move                 | After                                       |
| -------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------- |
| `databaseMs` in `/api/health`, on a new connection, then twice more        | 1,550, then 221 and 221         | **40, then 4 and 3**                        |
| Continue as a guest                                                        | opens without the 4 s notice    | the same                                    |
| Make a board, name it, add a note, read it through the REST API and reload | not repeated                    | name and note are there, right after typing |
| A selected object near the right edge                                      | **the bar above it is cut off** | not repeated                                |

### The AI with a real model

On the live link, with `AI_MODEL` set to `gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash` on Google's free plan. All notes were invented for the test. The page doesn't show which of the three answered.

| Request                                                                  | Answer after | What came back                                                                                                                      |
| ------------------------------------------------------------------------ | ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Group 10 notes                                                           | about 5 s    | two groups of 3 and 2 notes, 5 left alone, none lost or invented                                                                    |
| Summarize the board                                                      | about 12 s   | three themes with their notes, one task with the owner its note names, and "no decision", which is true                             |
| Diagram of a web app: frontend, gateway, auth, PostgreSQL, Redis, worker | about 6 s    | exactly these six parts and five arrows. **One arrow ran through a box and texts overlapped**                                       |
| Diagram of a library loan with an "if" (after the move)                  | under 30 s   | **too coarse:** reader, desk and stock with arrows there and back, but no step for "not in stock". The arrows hid each other's text |

All four worked at the first try. The groups, the summary and the first diagram were applied or read, and after a reload everything was still there. A shape of the diagram was then renamed, and the REST API returned the new name.

The next version draws the two diagrams without these overlaps. This was checked with the same answers, repeated by the stand-in. It also asks the model for the steps of a process and not its people. **Whether a real model follows that was not tried yet.**

## Load

`pnpm test:load`. Services, databases and the load generator shared **one machine with 4 cores** (Intel Xeon, 2.3 GHz), so there was no network in between. A real deployment will be slower by the time a request travels. These runs show how the code behaves, not what the live link reaches.

Traffic: every person changes an object about 10 times a second over WebSocket, as when dragging. Two REST clients for each board create and change objects without a pause. In the end, every person's copy is compared with the server's.

| Measured                                           | 5 boards × 8 people, 20 s | 10 boards × 10 people, 15 s |
| -------------------------------------------------- | ------------------------- | --------------------------- |
| Live edits                                         | 398 a second              | 981 a second                |
| A live edit reaches another person, p50 / p95      | 2 / 12 ms                 | 6 / 23 ms                   |
| REST create, p50 / p95                             | 13 / 33 ms                | 22 / 52 ms                  |
| REST change, p50 / p95                             | 13 / 32 ms                | 21 / 51 ms                  |
| REST requests                                      | 248 a second              | 398 a second                |
| 100 creations in one moment, p50 / p95, five times | 237 / 472 ms              | 149 / 276 ms                |
| Failed requests                                    | 0 of 5,450                | 0 of 6,458                  |
| Lost WebSocket connections                         | 0 of 51                   | 0 of 111                    |
| Boards where everyone ended with the same content  | 5 of 5                    | 10 of 10                    |

A create is answered only after its row is in PostgreSQL. So the REST times are also the time it takes to store a change. No database error was logged.

**Not measured:** the point where it breaks. The heavier run was still free of errors.

### On a tenth of a processor

Render's free plan gives 0.1 processor and 512 MB. The packed server was run with exactly these limits, enforced by the system. PostgreSQL, Redis and the load generator ran outside the limit on the same machine. **On the real host, the way to the database comes on top.**

| Measured                                                     | Result                                        |
| ------------------------------------------------------------ | --------------------------------------------- |
| From start to ready, three starts                            | 4.0 to 4.1 s (Render's own part not included) |
| `POST /api/eval/session`, the first request after a start    | 0.3 to 0.4 s                                  |
| 100 creations in one moment, right after a start, twice      | all stored, the last one after 4.6 and 5.7 s  |
| The same again, three more times each                        | all stored, the last one after 2.9 to 5.6 s   |
| 300 creations in one moment on 5 boards, right after a start | all stored, the last one after 18.6 s         |
| 10 people editing on 2 boards for 15 s, 100 edits a second   | 0 failed requests, 0 lost connections         |
| A live edit reaches another person meanwhile, p50 / p95      | 68 / 259 ms                                   |
| Most memory used                                             | 239 MB in this run, 317 MB in an earlier one  |

**Again after the change to the permission checks**, once each, with the same limits:

| Measured                                                              | Database next to the server | Database 210 ms away |
| --------------------------------------------------------------------- | --------------------------- | -------------------- |
| 100 creations in one moment, right after a start: the last one stored | 10.1 s                      | 4.9 s                |
| The same again, three more times                                      | 3.3 to 5.0 s                | 2.7 to 5.1 s         |

All 800 were stored. The two columns differ by chance more than by the database: the processor is the limit.

Requests queue and none is refused. A caller that gives up after less than the times above would see a failure.

**Redis lost everything** while one AI request ran and one waited (process killed, started again empty): objects could still be created, new AI requests got a clear "try again" (503), the running one finished, and the waiting one was put back and finished after 42 s.

**Doing nothing:** no connection to PostgreSQL stays open, so it can fall asleep.

### With a database far away

Until the database moved, the live server needed about 0.2 s for one trip to it. This was copied on one machine, without the limit on the processor, by a small program that delays everything to and from PostgreSQL.

| 100 creations in one moment | Before                            | After                  |
| --------------------------- | --------------------------------- | ---------------------- |
| Right after a start         | **97 failed**, the last at 18.9 s | all stored after 1.9 s |
| The same again              | all stored after 17.6 and 21.5 s  | all stored after 0.8 s |

A guest start with a trip of 0.1 s took 1.5 s before and 0.75 s after: 7 trips and not 15.

### A board with 1,000 objects

| Measured                                                   | Result                                          |
| ---------------------------------------------------------- | ----------------------------------------------- |
| Join it over WebSocket, p50 / p95                          | 21 / 23 ms                                      |
| `GET` all objects, p50 / p95                               | 11 / 14 ms                                      |
| Visible in the browser after opening the address           | 0.9 s                                           |
| Moving the view, zoomed in                                 | 60 frames a second (100 of 1,000 objects drawn) |
| Moving the view, or one object, with the whole board shown | 60 frames a second                              |
| Dragging all 1,000 objects at once                         | 41 frames a second, 95% of frames within 50 ms  |

Browser numbers: `node tests/load/canvas.ts`, Chromium without a screen, 1440 × 900.

### Memory of each service

| Service  | Just started | 100 people editing | Afterwards |
| -------- | ------------ | ------------------ | ---------- |
| API      | 178 MB       | 372 MB             | 205 MB     |
| Realtime | 162 MB       | 327 MB             | 277 MB     |
| Worker   | 193 MB       | 159 MB             | 159 MB     |

"Afterwards" was read a minute later, while the last boards were still in memory. Boards leave memory a minute after their last use.
