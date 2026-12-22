import { join } from "node:path";
import {
  apiEnv,
  createLogger,
  listenHost,
  loadEnv,
  onShutdown,
  realtimeEnv,
  workerEnv,
} from "@mirro/config";
import { createDatabase, migrate } from "@mirro/database";
import { createApiServer, type Send } from "@mirro/api";
import { createRealtimeServer } from "@mirro/realtime";
import { createAiWorker, createProvider } from "@mirro/worker";

// All services in one process behind one port, for a host that gives a single small container.
//
// They are the same services, joined at their doors and not in their code: the API still only
// knows the realtime service's internal API, and the worker still gets its jobs from the queue.
// To split them again, start each app's own main.ts and set REALTIME_INTERNAL_URL.

// While the image is built, this only loads the code. Node then keeps what it compiled in
// NODE_COMPILE_CACHE, and the real start is a third faster.
if (process.argv.includes("--load-only")) process.exit(0);

const api = loadEnv(apiEnv, process.env);
const realtime = loadEnv(realtimeEnv, process.env);
const worker = loadEnv(workerEnv, process.env);
const log = createLogger("mirro", api.LOG_LEVEL);

// Bigger hosts have a step of their own for the database's updates. Here it is part of the start.
const migrations = await migrate(api.DATABASE_URL, join(import.meta.dirname, "migrations"));
if (migrations.length > 0) log.info({ migrations }, "updated the database");

// One process shares one memory, so after an error that nobody caught, none of it can be trusted.
// Node ends the process then, and the host starts a new one. Browsers keep their edits meanwhile.
const db = createDatabase(api.DATABASE_URL, api.DATABASE_POOL_SIZE);
const realtimeServer = createRealtimeServer(realtime, db, createLogger("realtime", api.LOG_LEVEL));
const aiWorker = createAiWorker(
  worker,
  db,
  await createProvider(worker),
  createLogger("worker", api.LOG_LEVEL),
);

// Between two processes this would be a request over the network. Handing it over directly saves
// a fifth of the work of each change, and keeps the internal API off every port.
const toRealtime: Send = async (url, { method, headers, body }) => {
  const answer = await realtimeServer.app.inject({
    method: method as "GET",
    url: new URL(url).pathname,
    headers,
    ...(body === undefined ? {} : { payload: body }),
  });
  return new Response(answer.payload, { status: answer.statusCode });
};
const apiServer = await createApiServer(api, db, createLogger("api", api.LOG_LEVEL), toRealtime);
// WebSockets come in at the API's port and are handed over too.
apiServer.server.on("upgrade", realtimeServer.handleUpgrade);
await apiServer.listen({ port: api.PORT, host: listenHost() });
log.info({ evalApi: api.ENABLE_EVAL_API, startMs: Math.round(performance.now()) }, "ready");

onShutdown(log, async () => {
  const finished = apiServer.close(); // no new requests, and the open ones get their answer
  realtimeServer.disconnect(); // they came in at the same port, which would wait for them
  await finished;
  await Promise.all([aiWorker.close(), realtimeServer.close()]); // save what is open
  await db.$disconnect();
});
