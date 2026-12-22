# Deployment

The website runs on Vercel. Everything that has to stay running is on Railway: the API, the realtime service, PostgreSQL and Redis. [Why two hosts](WALKTHROUGH.md#8-why-vercel-and-railway-together) is in the walkthrough.

```
Browser ── https ──> Vercel (website) ── /api/* ──> Railway: api ──┐ private network
   │                                                               v
   └────────── wss ──────────────────────> Railway: realtime ──> PostgreSQL, Redis
```

> **State of this guide.** The image's build steps and start commands were run in a clean folder, and `pnpm check:live` passed against the result. `.railway/railway.ts` passes the type check of Railway's own package. It has not been applied to a Railway account, `docker build` and `prisma migrate deploy` have not been run, and nothing is live yet.

## What you need

- A **Railway** account on a paid plan. The services must run without a break until the end of January. Prices are on Railway's site: compute is billed by use, idle time included.
- A **Vercel** account. The free Hobby plan is enough for the website.
- The code on GitHub, and both hosts' GitHub apps allowed to read the repository. Only the repository's owner can allow that.
- On your computer: Node 22.18 or newer, pnpm 10 and the Railway CLI (`npm install --global @railway/cli`).

## 1. Railway

`.railway/railway.ts` describes both services, both databases, all variables, health checks and the migration step. Run these in the repository:

```bash
pnpm install
railway login
railway init --name mirro
railway config plan
railway config apply
```

`plan` only shows what would be created. `apply` creates it and asks first.

Then give both services a public address. The API prints the address you need for Vercel.

```bash
railway domain --service realtime --port 4001
railway domain --service api --port 4000
railway redeploy --service api
```

The redeploy is needed because the API tells browsers where the realtime service is, and that address didn't exist before. Its very first deployment fails with `PUBLIC_REALTIME_URL: Invalid URL`. That is expected.

Check it: `https://<api address>/health` should show `"database": true` and `"redis": true`.

## 2. Vercel

Import the repository and set two things before the first deployment:

| Setting              | Value                                                                       |
| -------------------- | --------------------------------------------------------------------------- |
| Root Directory       | `apps/web`                                                                  |
| Environment variable | `API_URL` = `https://<api address>` from step 1, without a slash at the end |

`apps/web/vercel.json` holds the install and build commands. `API_URL` is read while the site is built, so a later change needs a new deployment.

## 3. Let the website in

Only the website's own address may use the API and the live connection. Put the production address in `.railway/railway.ts`:

```ts
const WEB_URL = "https://your-app.vercel.app";
```

Commit it, then run `railway config apply` again. Use the project's production address, not the longer address of a single deployment: Vercel asks for a login on those.

## 4. Check it

```bash
pnpm check:live https://your-app.vercel.app
```

This opens its own evaluation board and checks what the evaluator checks: the session endpoint, 100 creations at the same moment by two people, live updates, storage and roles. The browser tests can run against the live link too:

```bash
E2E_BASE_URL=https://your-app.vercel.app pnpm test:e2e
```

One thing to look at by hand: open the API's logs on Railway and find `remoteAddress` of a request. It should be your own address, not one of Vercel's. If it is Vercel's, change `TRUST_PROXY_HOPS`. It decides whose requests are counted together by the rate limit for people who aren't signed in.

## Variables

`.railway/railway.ts` sets all of these. The table is for checking, or for setting the services up by hand in Railway's dashboard.

| Variable                | api                                                | realtime                       | What it is                                                          |
| ----------------------- | -------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------- |
| `NODE_ENV`              | `production`                                       | `production`                   | Turns on secure cookies                                             |
| `PORT`                  | `4000`                                             | `4001`                         | Fixed, so the API knows where the realtime service is               |
| `DATABASE_URL`          | `${{postgres.DATABASE_URL}}`                       | same                           | Private address of PostgreSQL                                       |
| `REDIS_URL`             | `${{redis.REDIS_URL}}`                             | same                           | Private address of Redis                                            |
| `ALLOWED_ORIGINS`       | the website's address                              | same                           | Who may use the API and the live connection                         |
| `AUTH_SECRET`           | random, 64 characters                              | `${{api.AUTH_SECRET}}`         | Signs sign-in tokens. Must be the same in both.                     |
| `INTERNAL_API_SECRET`   | random, 64 characters                              | `${{api.INTERNAL_API_SECRET}}` | Lets the API call the realtime service. Same in both.               |
| `REALTIME_INTERNAL_URL` | `http://${{realtime.RAILWAY_PRIVATE_DOMAIN}}:4001` |                                | The realtime service on the private network                         |
| `PUBLIC_REALTIME_URL`   | `wss://${{realtime.RAILWAY_PUBLIC_DOMAIN}}/collab` |                                | What browsers connect to                                            |
| `ENABLE_EVAL_API`       | `true`                                             |                                | **Turns on `POST /api/eval/session`.** Without it, evaluation fails |
| `TRUST_PROXY_HOPS`      | `2`                                                |                                | Proxies in front of the API: Vercel's and Railway's                 |

All other variables have working defaults: see [.env.example](../.env.example).

By hand, each service also needs these settings:

| Setting            | api                                | realtime                           |
| ------------------ | ---------------------------------- | ---------------------------------- |
| Dockerfile path    | `infrastructure/docker/Dockerfile` | `infrastructure/docker/Dockerfile` |
| Start command      | `node apps/api/src/main.ts`        | `node apps/realtime/src/main.ts`   |
| Pre-deploy command | see below                          | none                               |
| Health check path  | `/health`                          | `/health`                          |
| Replicas           | 1                                  | 1, never more                      |

```bash
node packages/database/node_modules/prisma/build/index.js migrate deploy --config packages/database/prisma.config.ts
```

## When a new version goes out

- **Migrations** run before the new API version starts. If one fails, the old version keeps running.
- **The realtime service** saves every open board when Railway asks it to stop, then the new copy loads them. Browsers show "Reconnecting", keep accepting edits, and send them once they are back.
- **Backups:** turn on daily backups for the PostgreSQL volume in Railway's dashboard. Restoring one has not been tried.

## If something doesn't work

| What you see                                   | Likely cause                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------ |
| `Invalid environment configuration` in the log | The lines under it name each missing or wrong variable. Values are never printed.    |
| The page opens but stays on "Connecting"       | `ALLOWED_ORIGINS` isn't exactly the website's address, or realtime has no domain     |
| `403 bad_origin` when signing in               | Same: `ALLOWED_ORIGINS` on the API                                                   |
| `404` on `/api/eval/session`                   | `ENABLE_EVAL_API` isn't `true`                                                       |
| `/api/...` answers with a page, not JSON       | `API_URL` on Vercel is wrong or was set after the build. Correct it and deploy again |
