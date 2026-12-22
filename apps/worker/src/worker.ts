import { createServer } from "node:http";
import {
  AI_NOTICES,
  AI_QUEUE,
  aiJobOptions,
  listenHost,
  type AiNotice,
  type Logger,
  type WorkerEnv,
} from "@mirro/config";
import type { Database } from "@mirro/database";
import { Queue, UnrecoverableError, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { JobError } from "./model/errors.ts";
import type { ModelProvider } from "./model/provider.ts";
import { failJob, runJob, type JobContext } from "./run-job.ts";

/** Long enough that the API has surely put a new row on the queue. */
const LOST_AFTER_MS = 30_000;
const INTERRUPTED = "This request was interrupted. Try again.";
/**
 * How long one request to Redis waits for a new job. It returns at once when a job comes, so a
 * long wait delays nothing. BullMQ's own 5 seconds would mean half a million requests a month
 * from a worker that does nothing, and small Redis plans count requests.
 */
const WAIT_FOR_JOB_SECONDS = 60;
/** How often BullMQ looks for jobs whose worker died. */
const STALLED_CHECK_MS = 120_000;

export function createAiWorker(env: WorkerEnv, db: Database, provider: ModelProvider, log: Logger) {
  if (provider.name === "none") {
    log.warn("the AI facilitator is off: it needs AI_PROVIDER, AI_API_KEY and AI_MODEL");
  }
  // BullMQ waits for new jobs with a request that stays open, so it must never give up on one.
  const connect = () => {
    const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
    redis.on("error", (err) => log.warn({ err: err.message }, "redis unavailable"));
    return redis;
  };
  const [redis, blocking] = [connect(), connect()];
  const queue = new Queue(AI_QUEUE, { connection: redis });
  queue.on("error", () => {}); // the connection logs it already

  const ctx: JobContext = {
    db,
    provider,
    log,
    timeoutMs: env.AI_TIMEOUT_MS,
    // Only a hint to look again. If it gets lost, the browser finds out by asking.
    notify: (notice: AiNotice) =>
      void redis.publish(AI_NOTICES, JSON.stringify(notice)).catch(() => {}),
  };

  const worker = new Worker<{ jobId: string }>(
    AI_QUEUE,
    async (job) => {
      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      try {
        await runJob(ctx, job.data.jobId, lastAttempt);
      } catch (error) {
        // Tells BullMQ to skip the attempts that are left.
        if (error instanceof JobError && !error.retry) throw new UnrecoverableError(error.message);
        throw error;
      }
    },
    {
      connection: blocking,
      concurrency: env.AI_CONCURRENCY,
      limiter: { max: env.AI_JOBS_PER_MINUTE, duration: 60_000 },
      drainDelay: WAIT_FOR_JOB_SECONDS,
      stalledInterval: STALLED_CHECK_MS,
    },
  );
  worker.on("error", (err) => log.warn({ err: err.message }, "worker error"));
  // runJob() settles the row itself. This is for a job that was given up because its worker died
  // each time: there runJob() never got to the end. A row that is settled already isn't touched.
  worker.on("failed", (job) => {
    if (job) void giveUp(job).catch((err: unknown) => log.warn({ err }, "could not fail a job"));
  });
  async function giveUp(job: Job<{ jobId: string }>) {
    if ((await job.getState()) !== "failed") return; // another attempt follows
    const row = await db.aiJob.findUnique({ where: { id: job.data.jobId } });
    if (row) await failJob(ctx, row, INTERRUPTED);
  }

  /**
   * The row in PostgreSQL is the record, and Redis only delivers. A Redis that keeps its data in
   * memory forgets the queue when it restarts, and the rows would wait forever. This finds them.
   */
  async function reconcile() {
    const waiting = await db.aiJob.findMany({
      where: {
        status: { in: ["queued", "processing"] },
        createdAt: { lt: new Date(Date.now() - LOST_AFTER_MS) },
      },
      select: { id: true, boardId: true },
      take: 200,
    });
    for (const row of waiting) {
      const job = await queue.getJob(row.id);
      const state = job ? await job.getState() : "missing";
      if (state === "missing") {
        log.warn({ jobId: row.id }, "job was not on the queue, adding it again");
        await queue.add("run", { jobId: row.id }, aiJobOptions(row.id));
      } else if (state === "failed" || state === "completed") {
        await failJob(ctx, row, INTERRUPTED);
      }
    }
  }
  const safely = () =>
    void reconcile().catch((err: unknown) => log.warn({ err }, "could not look for lost jobs"));
  // Redis can only have forgotten something when the connection to it broke. So this looks on
  // every new connection, and once more for rows that were too new at that moment. There is no
  // regular check, because it would keep a database awake that is meant to sleep.
  let later: ReturnType<typeof setTimeout> | undefined;
  const onReady = () => {
    safely();
    clearTimeout(later);
    later = setTimeout(safely, LOST_AFTER_MS + 5_000);
  };
  redis.on("ready", onReady);
  if (redis.status === "ready") onReady();

  // No query here, for the same reason as in the API's health check.
  const health = createServer((_request, response) => {
    const ready = redis.status === "ready";
    response.writeHead(ready ? 200 : 503, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        status: ready ? "ok" : "degraded",
        service: "worker",
        redis: ready,
        provider: provider.name,
        models: provider.models,
      }),
    );
  });

  return {
    queue,
    reconcile,
    listen: (port: number) =>
      new Promise<void>((resolve) => health.listen(port, listenHost(), resolve)),
    /** Lets running jobs finish. If the host won't wait, another worker picks them up again. */
    async close() {
      clearTimeout(later);
      health.close();
      await worker.close();
      await queue.close();
      redis.disconnect();
      blocking.disconnect();
    },
  };
}
