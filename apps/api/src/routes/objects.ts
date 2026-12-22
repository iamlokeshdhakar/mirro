import { createHash } from "node:crypto";
import { HttpError } from "@mirro/config";
import { createObjectSchema, objectIdSchema, patchObjectSchema } from "@mirro/schemas";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { recordActivity, requireBoard, type AppContext } from "../context.ts";

const MAX_KEY_LENGTH = 200;

/**
 * Clients that may retry send an Idempotency-Key header. The new object's id is derived
 * from it, so a repeated request finds the object that already exists instead of adding
 * another one. No table of past requests is needed.
 */
function idFromKey(request: FastifyRequest, boardId: string, userId: string): string | undefined {
  const key = request.headers["idempotency-key"];
  if (typeof key !== "string" || key === "") return undefined;
  if (key.length > MAX_KEY_LENGTH) {
    throw new HttpError(400, "invalid_request", "Idempotency-Key is too long");
  }
  const hash = createHash("sha256")
    .update(JSON.stringify([boardId, userId, key]))
    .digest("base64url");
  return `idem_${hash.slice(0, 32)}`;
}

function objectId(request: FastifyRequest): string {
  const parsed = objectIdSchema.safeParse((request.params as { id?: string }).id);
  if (!parsed.success) throw new HttpError(404, "object_not_found", "This object doesn't exist");
  return parsed.data;
}

export function objectRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/boards/:boardId/objects", async (request) => {
    const { boardId } = await requireBoard(ctx, request, "board:read");
    return { objects: await ctx.realtime.getObjects(boardId) };
  });

  app.post("/api/boards/:boardId/objects", async (request, reply) => {
    const { boardId, user } = await requireBoard(ctx, request, "board:edit");
    const input = createObjectSchema.parse(request.body);
    const id = await ctx.realtime.createObject(
      boardId,
      input,
      user,
      idFromKey(request, boardId, user.id),
    );
    recordActivity(ctx, request, boardId, user.id, "object.created", { id, type: input.type });
    return reply.status(201).send({ id });
  });

  app.patch("/api/boards/:boardId/objects/:id", async (request) => {
    const { boardId } = await requireBoard(ctx, request, "board:edit");
    return ctx.realtime.updateObject(
      boardId,
      objectId(request),
      patchObjectSchema.parse(request.body),
    );
  });

  app.delete("/api/boards/:boardId/objects/:id", async (request, reply) => {
    const { boardId, user } = await requireBoard(ctx, request, "board:edit");
    const id = objectId(request);
    await ctx.realtime.deleteObject(boardId, id);
    recordActivity(ctx, request, boardId, user.id, "object.deleted", { id });
    return reply.status(204).send();
  });
}
