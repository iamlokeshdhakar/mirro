import type { AiNotice, Logger } from "@mirro/config";
import { readObjects } from "@mirro/crdt";
import { loadBoard, type AiJob, type Database, type Prisma } from "@mirro/database";
import { createAiJobSchema } from "@mirro/schemas";
import { fromProvider, JobError, unusable } from "./model/errors.ts";
import type { ModelProvider } from "./model/provider.ts";
import { wireSchema } from "./model/schema.ts";
import { PROMPTS } from "./prompts/index.ts";
import { clusterTask } from "./tasks/cluster.ts";
import { diagramTask } from "./tasks/diagram.ts";
import { summaryTask } from "./tasks/summary.ts";
import type { Task } from "./tasks/task.ts";

export interface JobContext {
  db: Database;
  provider: ModelProvider;
  timeoutMs: number;
  notify: (notice: AiNotice) => void;
  log: Logger;
}

/** Jobs in these states can still change. "completed" and "failed" are final. */
const ACTIVE = { in: ["queued", "processing"] } satisfies Prisma.EnumAiJobStatusFilter;

/**
 * Runs one attempt of a job and moves its row through the states:
 *
 *   queued -> processing -> completed
 *                        -> queued      a retry will follow
 *                        -> failed      final
 *
 * The queue can deliver a job twice, for example when a worker dies halfway. Every change is
 * therefore conditional on the row still being active, and a finished job is never touched.
 */
export async function runJob(ctx: JobContext, jobId: string, lastAttempt: boolean): Promise<void> {
  const { db } = ctx;
  const claimed = await db.aiJob.updateManyAndReturn({
    where: { id: jobId, status: ACTIVE },
    data: { status: "processing", startedAt: new Date(), attempts: { increment: 1 } },
  });
  const job = claimed[0];
  if (!job) return; // finished already, or its board was deleted
  const log = ctx.log.child({ jobId, boardId: job.boardId, type: job.jobType });
  const move = async (data: Prisma.AiJobUpdateManyMutationInput & { status: AiJob["status"] }) => {
    const { count } = await db.aiJob.updateMany({ where: { id: jobId, status: ACTIVE }, data });
    if (count > 0) ctx.notify({ boardId: job.boardId, jobId, status: data.status });
  };
  ctx.notify({ boardId: job.boardId, jobId, status: "processing" });

  try {
    const { result, usage } = await answer(ctx, job);
    await move({
      status: "completed",
      resultData: result as unknown as Prisma.InputJsonValue,
      usage,
      completedAt: new Date(),
    });
    // Counts only. What people wrote and what the model answered stay out of the log.
    log.info({ ...usage, attempt: job.attempts }, "ai job completed");
  } catch (error) {
    const failure = error instanceof JobError ? error : fromProvider(error);
    log.warn(
      {
        err: failure.cause ?? failure,
        model: modelFor(ctx.provider, job),
        attempt: job.attempts,
        retry: failure.retry,
      },
      failure.message,
    );
    if (failure.retry && !lastAttempt) await move({ status: "queued" });
    else await failJob(ctx, job, failure.message);
    throw failure;
  }
}

export async function failJob(
  { db, notify }: Pick<JobContext, "db" | "notify">,
  job: Pick<AiJob, "id" | "boardId">,
  message: string,
) {
  const { count } = await db.aiJob.updateMany({
    where: { id: job.id, status: ACTIVE },
    data: { status: "failed", errorMessage: message, completedAt: new Date() },
  });
  if (count > 0) notify({ boardId: job.boardId, jobId: job.id, status: "failed" });
}

async function answer({ db, provider, timeoutMs }: JobContext, job: AiJob) {
  // Read from the database and not from the realtime service, so AI work can't slow it down.
  const { doc } = await loadBoard(db, job.boardId);
  const objects = readObjects(doc);
  doc.destroy();

  const input = createAiJobSchema.parse({ ...(job.inputData as object), type: job.jobType });
  const ask = <A, R>(task: Task<A, R>) => askModel(provider, job, task, timeoutMs);
  switch (input.type) {
    case "cluster":
      return ask(clusterTask(objects, input.objectIds));
    case "diagram":
      return ask(diagramTask(objects, input.objectIds, input.prompt));
    case "summary":
      return ask(summaryTask(objects, input.objectIds));
  }
}

/**
 * Each model has its own limits and its own bad moments, so a second attempt has a better chance
 * with another one. After the last it starts over with the first.
 */
const modelFor = (provider: ModelProvider, { attempts }: Pick<AiJob, "attempts">) =>
  provider.models[(attempts - 1) % provider.models.length]!;

async function askModel<A, R>(
  provider: ModelProvider,
  job: Pick<AiJob, "jobType" | "attempts">,
  task: Task<A, R>,
  timeoutMs: number,
) {
  const model = modelFor(provider, job);
  const started = performance.now();
  const reply = await provider.ask({
    model,
    system: PROMPTS[job.jobType],
    content: JSON.stringify(task.content),
    schema: wireSchema(task.schema),
    schemaName: job.jobType,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const usage = {
    provider: provider.name,
    model,
    inputTokens: reply.inputTokens,
    outputTokens: reply.outputTokens,
    durationMs: Math.round(performance.now() - started),
  };
  try {
    // Three checks: is it JSON, does it have the right shape, and does it make sense?
    return { result: task.finish(task.schema.parse(JSON.parse(reply.text))), usage };
  } catch (error) {
    throw unusable(error);
  }
}
