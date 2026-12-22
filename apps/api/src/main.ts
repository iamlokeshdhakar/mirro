import { apiEnv, createLogger, listenHost, loadEnv, onShutdown } from "@mirro/config";
import { createDatabase } from "@mirro/database";
import { createApiServer } from "./server.ts";

const env = loadEnv(apiEnv, process.env);
const log = createLogger("api", env.LOG_LEVEL);
const db = createDatabase(env.DATABASE_URL, env.DATABASE_POOL_SIZE);
const app = await createApiServer(env, db, log);

await app.listen({ port: env.PORT, host: listenHost() });
log.info({ evalApi: env.ENABLE_EVAL_API }, "api ready");
onShutdown(log, async () => {
  await app.close();
  await db.$disconnect();
});
