# AI usage log

An AI coding assistant (Claude) wrote the code, tests and documents in this repository, working from the project brief and from decisions by the author. This file says which is which.

## Decided by the author

| When (IST)         | Decision                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------- |
| 22 Dec 2026, 07:18 | The brief: separate services, a CRDT, PostgreSQL, Redis with a queue, and the AI features |
| 22 Dec 2026, 07:22 | Install the starter's UI packages, deploy on Vercel, hand the code over as a zip          |
| 22 Dec 2026, 07:27 | Website on Vercel, services and databases on Railway                                      |
| 22 Dec 2026, 08:22 | Nothing may cost money, so not Railway                                                    |
| 22 Dec 2026, 08:24 | Services on Render's free plan, without a payment card                                    |
| 22 Dec 2026, 10:20 | The database moves to Singapore, next to the server                                       |

## Written by the AI

| Part                            | Written by the AI | Checked by                                           | Reviewed by the author |
| ------------------------------- | ----------------- | ---------------------------------------------------- | ---------------------- |
| Data model and storage          | all               | integration tests, including a killed server process | not yet                |
| API and evaluation endpoints    | all               | integration tests with parallel requests             | not yet                |
| Realtime service                | all               | integration tests with several clients               | not yet                |
| AI worker and its prompts       | all               | tests with a stand-in, four requests to a real model | not yet                |
| Canvas, dashboard, offline mode | all               | browser tests                                        | not yet                |
| Deployment files                | all               | build and start commands run in a clean folder       | not yet                |
| Documents, this one included    | all               | against the code                                     | not yet                |

The choice of libraries inside the brief's limits (Yjs with Hocuspocus, Fastify, Prisma, BullMQ) was the AI's. The reasons and the alternatives are in [WALKTHROUGH.md](WALKTHROUGH.md).

## Written, tested, and then replaced

- **Deployment.** The first version was for a paid host with a container for each service. It was removed when the rule became "no money", and `apps/combined`, `render.yaml` and the guide were written.
- **Database updates at the start.** First the server started Prisma's own tool. That is too heavy for the free server and couldn't be tried in the AI's workspace, so a small runner that keeps the same records replaced it.
- **Finding lost AI jobs.** First the worker looked every minute. That would have kept a free database awake all day, so it now looks after each new connection to Redis.
- **The call from the API to the realtime service** is handed over directly when both share a process. Measurements showed that the way over the network took a fifth of the time.

## What the AI got wrong on the way

These were found by running the code, and each has a test or a check now.

- An object could be confirmed to the caller before it was stored. A crash at that moment lost 1 of 25 objects.
- Sign-in requests never finished, because of how Fastify treats a returned reply.
- A double click on a note made a new note instead of opening it.
- An open board didn't survive a reload while offline.
- With all services at one port, a stopping server waited 10 seconds for its own live connections and was then cut off.
- On the live link, the colors for a new note overlapped on a desktop and were cut off on a phone. No test had looked at them.
- On the live link, starting as a guest took several seconds: 15 trips to the database, one after the other. Now it is 7.
- The notice about a sleeping server also appeared when the server was only slow.
- With the live database 0.2 seconds away, a burst of 100 creations would have failed: each request made five trips to it.
- All attempts of an AI request asked the same model, also when that one was overloaded.
- A real model's diagram had an arrow through a box and texts on top of each other. The stand-in's prepared answers had been too tidy to show it.
- For a process, the prompt made a real model draw the people and not the steps.
- The bar above a selected object was cut off near the right edge of the screen.
- The production build for both hosts would have failed, because a root install script ran without the files it needs.
