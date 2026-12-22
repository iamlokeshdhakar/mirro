import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { errorHandler, HttpError, type ApiEnv, type Logger } from "@mirro/config";
import type { Database } from "@mirro/database";
import { createHash } from "node:crypto";
import Fastify, { type FastifyBaseLogger } from "fastify";
import { ActivityLog } from "./activity-log.ts";
import { AiQueue } from "./ai-queue.ts";
import { SESSION_COOKIE, type AppContext } from "./context.ts";
import { RealtimeClient, type Send } from "./realtime-client.ts";
import { aiRoutes } from "./routes/ai.ts";
import { authRoutes } from "./routes/auth.ts";
import { boardRoutes } from "./routes/boards.ts";
import { evalRoutes } from "./routes/eval.ts";
import { objectRoutes } from "./routes/objects.ts";
import { workspaceRoutes } from "./routes/workspaces.ts";

export type { Send };

export async function createApiServer(env: ApiEnv, db: Database, log: Logger, toRealtime?: Send) {
  const ctx: AppContext = {
    env,
    db,
    realtime: new RealtimeClient(env.REALTIME_INTERNAL_URL, env.INTERNAL_API_SECRET, toRealtime),
    aiQueue: new AiQueue(env.REDIS_URL, log),
    activity: new ActivityLog(db, log),
  };
  const app = Fastify({
    loggerInstance: log as FastifyBaseLogger,
    bodyLimit: 256 * 1024,
    trustProxy: (_address, hop) => hop < env.TRUST_PROXY_HOPS,
  });
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler((_request, reply) =>
    reply.status(404).send(new HttpError(404, "route_not_found", "No such endpoint").toBody()),
  );

  await app.register(helmet, { contentSecurityPolicy: false }); // this service returns only JSON
  await app.register(cors, { origin: env.ALLOWED_ORIGINS, credentials: true });
  await app.register(cookie);
  await app.register(rateLimit, {
    max: env.RATE_LIMIT_PER_MINUTE,
    timeWindow: "1 minute",
    allowList: (request) => request.url === "/health" || request.url === "/api/health",
    // One bucket per token rather than per address, so an office behind one address, or an
    // evaluator driving four users, isn't treated as one busy person.
    keyGenerator: (request) => {
      const credential = request.headers.authorization ?? request.cookies[SESSION_COOKIE];
      return credential ? createHash("sha256").update(credential).digest("base64") : request.ip;
    },
  });

  // Cookies are sent by the browser automatically, so a change that relies on one must also
  // come from our own pages. Bearer tokens aren't automatic and need no such check.
  app.addHook("onRequest", async (request) => {
    const { origin, authorization } = request.headers;
    const isChange = !["GET", "HEAD", "OPTIONS"].includes(request.method);
    if (isChange && !authorization && origin && !env.ALLOWED_ORIGINS.includes(origin)) {
      throw new HttpError(403, "bad_origin", "Requests from this website aren't allowed");
    }
  });

  // The website's host sits in front of the API and may keep replies that don't forbid it. Every
  // reply here depends on who asks, so none may be kept.
  app.addHook("onSend", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
  });

  const health = async () => {
    const start = performance.now();
    // One small query, so its time is about one trip to the database. A database in a far
    // region shows up here as hundreds of milliseconds, and every request pays it many times.
    const query = db.$queryRaw`SELECT 1`.then(
      () => Math.round(performance.now() - start),
      () => null,
    );
    const [databaseMs, redis] = await Promise.all([query, ctx.aiQueue.isReady()]);
    const database = databaseMs !== null;
    // Without Redis only the AI features stop, so the service still counts as healthy.
    return { status: database ? "ok" : "degraded", service: "api", database, databaseMs, redis };
  };
  app.get("/api/health", async (_request, reply) => {
    const state = await health();
    return reply.status(state.database ? 200 : 503).send(state);
  });
  // The host asks this every few seconds. It only says that the process answers: a query each
  // time would keep a database awake that is meant to sleep while nobody uses it.
  app.get("/health", () => ({ status: "ok", service: "api" }));

  authRoutes(app, ctx);
  workspaceRoutes(app, ctx);
  boardRoutes(app, ctx);
  objectRoutes(app, ctx);
  aiRoutes(app, ctx);
  if (env.ENABLE_EVAL_API) evalRoutes(app, ctx);

  app.addHook("onClose", async () => {
    await ctx.activity.close();
    await ctx.aiQueue.close();
  });
  return app;
}
