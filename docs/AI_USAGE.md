# AI usage log

An AI coding assistant (Claude) wrote the code, tests and documents in this repository, working from the project brief and from decisions by the author. This file says which is which.

## Decided by the author

| When (IST)         | Decision                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------- |
| 22 Dec 2026, 07:18 | The brief: separate services, a CRDT, PostgreSQL, Redis with a queue, and the AI features |
| 22 Dec 2026, 07:22 | Install the starter's UI packages, deploy on Vercel, hand the code over as a zip          |
| 22 Dec 2026, 07:27 | Website on Vercel, services and databases on Railway                                      |

## Written by the AI

| Part                            | Written by the AI | Checked by                                           | Reviewed by the author |
| ------------------------------- | ----------------- | ---------------------------------------------------- | ---------------------- |
| Data model and storage          | all               | integration tests, including a killed server process | not yet                |
| API and evaluation endpoints    | all               | integration tests with parallel requests             | not yet                |
| Realtime service                | all               | integration tests with several clients               | not yet                |
| Canvas, dashboard, offline mode | all               | browser tests                                        | not yet                |
| Deployment files                | all               | build and start commands run in a clean folder       | not yet                |
| Documents, this one included    | all               | against the code                                     | not yet                |

The choice of libraries inside the brief's limits (Yjs with Hocuspocus, Fastify, Prisma, BullMQ) was the AI's. The reasons and the alternatives are in [WALKTHROUGH.md](WALKTHROUGH.md).

## What the AI got wrong on the way

These were found by running the code, and each has a test or a check now.

- An object could be confirmed to the caller before it was stored. A crash at that moment lost 1 of 25 objects.
- Sign-in requests never finished, because of how Fastify treats a returned reply.
- A double click on a note made a new note instead of opening it.
- An open board didn't survive a reload while offline.
- The production build for both hosts would have failed, because a root install script ran without the files it needs.
