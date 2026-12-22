import { createLogger, loadEnv, onShutdown, realtimeEnv } from "@mirro/config";
import { createDatabase } from "@mirro/database";
import { createRealtimeServer } from "./server.ts";

const env = loadEnv(realtimeEnv, process.env);
const log = createLogger("realtime", env.LOG_LEVEL);
const db = createDatabase(env.DATABASE_URL, env.DATABASE_POOL_SIZE);
const server = createRealtimeServer(env, db, log);

await server.listen(env.PORT);
onShutdown(log, async () => {
  await server.close();
  await db.$disconnect();
});
