# Deployment

Four free accounts, no payment card, about five forms to fill in. Everything happens in the browser.

```
Browser ── https ──> Vercel: website ── /api/* ──> Render: one small server ──> Neon: PostgreSQL
   │                                                API + realtime + AI worker ─> Render: Redis
   └────────────── wss (live edits) ──────────────────────^        └──> AI provider
```

> **State of this guide.** These steps were followed on 22 December 2026, and the site is live. "If Render asks for a card" is untested. Button names are from the hosts' documentation of December 2026.

**If a site asks for a payment card, stop there and don't enter one.** None of these plans needs one according to their pages. Render's support has said in its forum that it may still ask some accounts for a card to check who they are. See [If Render asks for a card](#if-render-asks-for-a-card).

Keep a note open while you work. You will collect three values: the **database address**, the **AI key** and the **server address**. The first two are secrets. Paste them only into the fields named below, never into a file, a chat or GitHub.

## 1. Code on GitHub

The repository has to be public for the evaluation. On GitHub, open **Settings**, scroll to the bottom and check that the visibility says "public".

## 2. Database: Neon

1. Sign up at [neon.com](https://neon.com) with GitHub or Google.
2. Create a project. Name: `mirro`. Region: **AWS Asia Pacific (Singapore)**, so it is next to the server. The region can't be changed later.
3. Press **Connect**. Switch **Connection pooling** off, then copy the text that starts with `postgresql://`. This is your **database address**.

There is nothing to set up inside. The server creates its tables when it starts.

## 3. AI key: Google AI Studio

Skip this if you want to do it later. Everything else works without it.

1. Open [aistudio.google.com](https://aistudio.google.com), sign in, and go to **API Keys**.
2. Press **Create API key** and copy it. This is your **AI key**.

Leave billing off, then nothing can cost money. In exchange, Google may use what is sent on the free plan to improve its products, so don't put anything confidential on a board you use the AI on. [Other providers](#another-ai-provider) work too.

## 4. Server: Render

1. Sign up at [render.com](https://render.com) with GitHub.
2. Press **New**, then **Blueprint**. Press **Connect** next to the repository. If it isn't in the list, Render first has to be allowed to see it: follow its link to GitHub.
3. Name: `mirro`. Branch: `main`. Render finds `render.yaml` and lists what it will create: a web service `mirro` and a Key Value `mirro-redis`. Both have to say **Free**.
4. It asks for three values:

   | Field             | What to enter                                        |
   | ----------------- | ---------------------------------------------------- |
   | `DATABASE_URL`    | the database address from step 2                     |
   | `ALLOWED_ORIGINS` | `http://localhost:3000` for now, step 6 corrects it  |
   | `AI_API_KEY`      | the AI key from step 3. Without one, leave it empty. |

5. Press **Deploy Blueprint**. Open the service `mirro` and wait until it says **Live**. The first time it builds everything and takes longer.
6. At the top is an address such as `https://mirro-ab12.onrender.com`. This is your **server address**. Open it with `/api/health` at the end. You should see `"database":true` and `"redis":true`. `databaseMs` is the time of one small database query. If it stays above 100 when you reload, check that Neon and Render are both in Singapore: every request makes several such trips.

## 5. Website: Vercel

1. Sign up at [vercel.com](https://vercel.com) with GitHub and choose the **Hobby** plan.
2. Press **Add New**, then **Project**, and **Import** next to the repository.
3. Next to **Root Directory** press **Edit** and choose `apps/web`.
4. Under **Environment Variables** add one. Name: `API_URL`. Value: your server address, without a slash at the end.
5. Press **Deploy**. Afterwards, copy the address under **Domains**, such as `https://mirro-xyz.vercel.app`. Not the longer one with random letters: that one asks visitors to log in. **This is your live link.**

## 6. Let the website in

The server only talks to the website it knows.

1. On Render, open `mirro`, then **Environment**.
2. Change `ALLOWED_ORIGINS` to your live link, without a slash at the end, and save with a deploy.

## 7. Check it

1. Open the live link, press **Get started**, then **Continue as a guest**. The board's top bar should say **Synced**.
2. Open the same board in a second window and move a note. It should move in both.
3. Press **Group notes** in the AI panel. The automated tests use a stand-in for the model, so this is the first time a real one answers.

With Node and pnpm on your computer, this repeats what the evaluator does, 100 creations at the same moment included:

```bash
pnpm install
pnpm check:live https://your-live-link.vercel.app
```

## What free means here

- **The server sleeps** after 15 minutes without a visitor, and Render needs about a minute to start it again. The first request in that time waits and then works: Vercel holds it for up to 2 minutes. Someone who signs in meanwhile sees a notice that the server has to start first. A board that is open keeps it awake.
- **It is small:** a tenth of a processor. 100 creations at the same moment all arrive, the last one after 3 to 10 seconds. [Measured](TEST_REPORT.md#on-a-tenth-of-a-processor).
- **Render** gives 750 hours a month, which is one server all month long. Don't add a second free web service to the same account.
- **Neon** gives 100 compute hours a month, which is about 400 hours of its smallest size. The database falls asleep after 5 minutes without a request, and Mirro asks it nothing while nobody works.
- **Redis** keeps nothing when it restarts. No board is affected. An AI request that was waiting is put back on the queue.
- **Without a card**, each of these stops at its limit instead of charging. Render stops services until the end of the month when the traffic is used up.

**Keeping it awake with regular pings is not set up.** Render's documentation doesn't say whether that is allowed, and its rules forbid getting around usage limits. Ask Render's support before doing it. To make sure that it is awake for a meeting, open the live link a few minutes earlier.

## If Render asks for a card

First try without the Blueprint, because Render's guide to its free plan describes this way:

1. **New**, **Key Value**. Name `mirro-redis`, region Singapore, **Maxmemory Policy** `noeviction`, plan **Free**. Copy its **Internal URL**.
2. **New**, **Web Service**, choose the repository. Language **Docker**, branch `main`, region Singapore, plan **Free**. Under **Advanced**: Dockerfile path `infrastructure/docker/Dockerfile`, health check path `/health`.
3. Add these environment variables:

   | Name                                    | Value                                                          |
   | --------------------------------------- | -------------------------------------------------------------- |
   | `DATABASE_URL`                          | the database address from step 2                               |
   | `REDIS_URL`                             | the Internal URL from above                                    |
   | `ALLOWED_ORIGINS`                       | `http://localhost:3000`, corrected in step 6                   |
   | `AUTH_SECRET` and `INTERNAL_API_SECRET` | press **Generate** for each, so they differ                    |
   | `ENABLE_EVAL_API`                       | `true`                                                         |
   | `DATABASE_POOL_SIZE`                    | `10`                                                           |
   | `TRUST_PROXY_HOPS`                      | `2`                                                            |
   | `AI_PROVIDER`                           | `openai`                                                       |
   | `AI_BASE_URL`                           | `https://generativelanguage.googleapis.com/v1beta/openai/`     |
   | `AI_MODEL`                              | `gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash` |
   | `AI_API_KEY`                            | the AI key from step 3                                         |

If it still asks for a card, stop. The server is an ordinary Docker image and can run at another host.

## Another AI provider

Any provider that offers OpenAI's API with structured output works. On Render, open `mirro`, then **Environment**. Both plans below were free in December 2026.

| Variable               | Google Gemini                                                  | Groq                             |
| ---------------------- | -------------------------------------------------------------- | -------------------------------- |
| `AI_PROVIDER`          | `openai`                                                       | `openai`                         |
| `AI_BASE_URL`          | `https://generativelanguage.googleapis.com/v1beta/openai/`     | `https://api.groq.com/openai/v1` |
| `AI_MODEL`             | `gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash` | `openai/gpt-oss-120b`            |
| `AI_MAX_OUTPUT_TOKENS` | leave it out                                                   | `4000`                           |

Groq's page names 10 requests a minute, 100 a day and 8,000 tokens a minute for that model. Google shows its limits only in [AI Studio](https://aistudio.google.com/rate-limit). Other developers report 20 requests a day for its Flash models and several hundred for Flash-Lite, so Flash-Lite comes first. `AI_MODEL` can hold several names with commas between them. When one is busy or has reached a limit, Mirro asks the next one, four attempts in all, and then says what went wrong. For Anthropic's API set `AI_PROVIDER` to `anthropic` and leave `AI_BASE_URL` out.

## When a new version goes out

Push to `main`. Render and Vercel both build it by themselves.

- **The database** is updated when the new server starts, before it takes requests. If that fails, the old version keeps running.
- **Open boards** are saved when the old server stops. Browsers show "Reconnecting", keep accepting edits, and send them when they are back.
- **A new `API_URL`** on Vercel needs a new deployment there, because it is read while the site is built.

## Moving the database next to the server

A Neon project stays in the region it was made in. While the site holds nothing but tests, a new project is the simplest way:

1. In Neon, open the project's settings. If the region isn't **AWS Asia Pacific (Singapore)**, create a new project there, as in step 2.
2. On Render, open `mirro`, then **Environment**. Replace `DATABASE_URL` with the new address, and save with a deploy. The tables are made at the start.
3. Open `/api/health` twice. The second `databaseMs` should be far below 100.
4. Delete the old project when everything works. Its boards and accounts are gone then.

## If something doesn't work

| What you see                                    | Likely cause                                                                                                         |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `Invalid environment configuration` in the log  | The lines under it name each missing or wrong variable. Values are never printed.                                    |
| The page opens but stays on "Connecting"        | `ALLOWED_ORIGINS` on Render isn't exactly the live link                                                              |
| `403 bad_origin` when signing in                | the same                                                                                                             |
| "The AI facilitator isn't set up"               | `AI_API_KEY` on Render is empty                                                                                      |
| "The AI provider is busy" or "can't be reached" | The log on Render names the model and the provider's own words. Check the limits in AI Studio, and change `AI_MODEL` |
| Everything is a little slow                     | `databaseMs` in `/api/health`. Above 100 means that the database is in another region than the server: see below     |
| `404` on `/api/eval/session`                    | `ENABLE_EVAL_API` isn't `true`                                                                                       |
| `/api/...` answers with a page, not JSON        | The server is starting, or `API_URL` on Vercel is wrong. After a correction, deploy it again.                        |
| The build on Vercel doesn't find the project    | Root Directory isn't `apps/web`                                                                                      |

## On a bigger host

The same Dockerfile builds an image in which each service runs on its own: `docker build -f infrastructure/docker/Dockerfile --target services .`

| Service  | Start command                    | Needs besides `DATABASE_URL` and `REDIS_URL`                                                                         |
| -------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| API      | `node apps/api/src/main.ts`      | both secrets, `ALLOWED_ORIGINS`, `REALTIME_INTERNAL_URL` (private address), `PUBLIC_REALTIME_URL`, `ENABLE_EVAL_API` |
| Realtime | `node apps/realtime/src/main.ts` | both secrets, `ALLOWED_ORIGINS`. **One copy only**, because it holds the boards.                                     |
| Worker   | `node apps/worker/src/main.ts`   | the `AI_` variables. As many copies as you like.                                                                     |

Before a new version starts, run `pnpm --filter @mirro/database migrate:deploy` once. That command is Prisma's own and hasn't been run yet. [.env.example](../.env.example) explains every variable.
