import { createLogger, loadEnv, onShutdown, workerEnv } from "@mirro/config";
import { createDatabase } from "@mirro/database";
import { createProvider } from "./model/provider.ts";
import { createAiWorker } from "./worker.ts";

const env = loadEnv(workerEnv, process.env);
const log = createLogger("worker", env.LOG_LEVEL);
const db = createDatabase(env.DATABASE_URL, env.DATABASE_POOL_SIZE);
const provider = await createProvider(env);
const worker = createAiWorker(env, db, provider, log);

await worker.listen(env.PORT);
log.info({ provider: provider.name, models: provider.models }, "worker ready");
onShutdown(log, async () => {
  await worker.close();
  await db.$disconnect();
});
