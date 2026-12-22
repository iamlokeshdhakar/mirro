import { createHash } from "node:crypto";
import { HttpError } from "@mirro/config";
import { Prisma, type AiJob } from "@mirro/database";
import { createAiJobSchema, type AiJobView } from "@mirro/schemas";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { isUniqueViolation } from "../accounts.ts";
import { recordActivity, requireBoard, type AppContext } from "../context.ts";

const toView = (job: AiJob): AiJobView => ({
  id: job.id,
  boardId: job.boardId,
  userId: job.userId,
  type: job.jobType,
  status: job.status,
  input: job.inputData,
  result: job.resultData as AiJobView["result"],
  error: job.errorMessage,
  createdAt: job.createdAt.toISOString(),
  completedAt: job.completedAt?.toISOString() ?? null,
});

const ACTIVE = { in: ["queued", "processing"] } satisfies Prisma.EnumAiJobStatusFilter;

/**
 * Accepts AI jobs and reports on them. Nothing here talks to a model: the worker does that,
 * so a slow answer can't hold up an API request or the live connection.
 */
export function aiRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db } = ctx;

  app.post("/api/boards/:boardId/ai-jobs", async (request, reply) => {
    const { boardId, user } = await requireBoard(ctx, request, "board:use-ai");
    const { type, ...input } = createAiJobSchema.parse(request.body);

    const lastHour = new Date(Date.now() - 3_600_000);
    const recent = await db.aiJob.count({
      where: { userId: user.id, createdAt: { gte: lastHour } },
    });
    if (recent >= ctx.env.AI_JOBS_PER_USER_PER_HOUR) {
      throw new HttpError(
        429,
        "ai_limit_reached",
        "You've reached the hourly limit for AI requests",
      );
    }

    // The same question about the same content is the same job, for as long as it is running.
    const objects = await ctx.realtime.getObjects(boardId);
    const documentVersion = createHash("sha256")
      .update(JSON.stringify(objects.map((o) => [o.id, o.updatedAt])))
      .digest("hex")
      .slice(0, 16);
    const scope = { ...input, objectIds: [...input.objectIds].sort() };
    const dedupeKey = createHash("sha256")
      .update(JSON.stringify([boardId, type, scope, documentVersion]))
      .digest("hex");

    let job: AiJob;
    try {
      job = await db.aiJob.create({
        data: {
          boardId,
          userId: user.id,
          jobType: type,
          inputData: { ...scope, documentVersion },
          dedupeKey,
        },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const running = await db.aiJob.findFirst({ where: { dedupeKey, status: ACTIVE } });
      if (!running) throw error; // it finished in this very moment; asking again starts a new one
      return reply.status(200).send({ job: toView(running) });
    }

    try {
      await ctx.aiQueue.add(job.id);
    } catch (err) {
      request.log.error({ err, jobId: job.id }, "could not queue AI job");
      const message = "The AI queue can't be reached right now. Try again shortly.";
      await db.aiJob.update({
        where: { id: job.id },
        data: { status: "failed", errorMessage: message, completedAt: new Date() },
      });
      throw new HttpError(503, "ai_queue_unavailable", message);
    }
    recordActivity(ctx, request, boardId, user.id, "ai.requested", { type });
    return reply.status(202).send({ job: toView(job) });
  });

  app.get("/api/boards/:boardId/ai-jobs", async (request) => {
    const { boardId } = await requireBoard(ctx, request, "board:read");
    const jobs = await db.aiJob.findMany({
      where: { boardId },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return { jobs: jobs.map(toView) };
  });

  app.get("/api/boards/:boardId/ai-jobs/:id", async (request) => {
    const { boardId } = await requireBoard(ctx, request, "board:read");
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const job = await db.aiJob.findFirst({ where: { id, boardId } });
    if (!job) throw new HttpError(404, "job_not_found", "This AI job doesn't exist");
    return { job: toView(job) };
  });
}
