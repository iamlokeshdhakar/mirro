import { AI_QUEUE, aiJobOptions, type Logger } from "@mirro/config";
import { Queue } from "bullmq";
import { Redis } from "ioredis";

/** Puts AI jobs on the queue. The job row in PostgreSQL is the record; Redis only delivers. */
export class AiQueue {
  private readonly redis: Redis;
  private readonly queue: Queue;

  constructor(redisUrl: string, log: Logger) {
    this.redis = new Redis(redisUrl, {
      // Fail a request quickly while Redis is down, instead of holding it open.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 3_000,
    });
    this.redis.on("error", (err) => log.warn({ err: err.message }, "redis unavailable"));
    this.queue = new Queue(AI_QUEUE, { connection: this.redis });
    this.queue.on("error", () => {}); // the connection logs it already
  }

  async add(jobId: string) {
    await this.queue.add("run", { jobId }, aiJobOptions(jobId));
  }

  async isReady(): Promise<boolean> {
    return this.redis.ping().then(
      () => true,
      () => false,
    );
  }

  async close() {
    await this.queue.close();
    this.redis.disconnect();
  }
}
