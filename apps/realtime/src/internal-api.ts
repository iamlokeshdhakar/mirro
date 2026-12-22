import { timingSafeEqual } from "node:crypto";
import { HttpError, type RealtimeEnv } from "@mirro/config";
import { InvalidObjectError, ObjectNotFoundError } from "@mirro/crdt";
import type { Database } from "@mirro/database";
import {
  createCommentSchema,
  createObjectSchema,
  objectIdSchema,
  patchObjectSchema,
} from "@mirro/schemas";
import type { Hocuspocus } from "@hocuspocus/server";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { NotStoredError, type BoardDocumentService } from "./board-document-service.ts";
import { refreshAccess, type ConnectionContext } from "./collaboration.ts";

const actor = z.object({ id: z.string(), name: z.string() });
const boardParams = z.object({ boardId: z.uuid() });
const itemParams = boardParams.extend({ id: objectIdSchema });

function toHttpError(error: unknown): unknown {
  if (error instanceof ObjectNotFoundError) {
    return new HttpError(404, "object_not_found", error.message);
  }
  if (error instanceof InvalidObjectError)
    return new HttpError(400, "invalid_request", error.message);
  if (error instanceof NotStoredError) {
    return new HttpError(
      503,
      "not_stored",
      "The change could not be saved yet. Try again shortly.",
    );
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "reason" in error &&
    error.reason === "unavailable"
  ) {
    return new HttpError(503, "board_unavailable", "This board can't be loaded right now.");
  }
  return error;
}

/**
 * The private door the API service uses. It checks a shared secret, not a user: the API has
 * already checked the user's token and role, and passes on who the user is.
 */
export function registerInternalApi(
  app: FastifyInstance,
  env: RealtimeEnv,
  db: Database,
  hocuspocus: Hocuspocus<ConnectionContext>,
  service: BoardDocumentService,
) {
  const expected = Buffer.from(env.INTERNAL_API_SECRET);

  app.register(
    async (internal) => {
      internal.addHook("onRequest", async (request) => {
        const given = Buffer.from(String(request.headers["x-internal-secret"] ?? ""));
        if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
          throw new HttpError(401, "unauthenticated", "Internal endpoint");
        }
      });

      const run = async <T>(work: Promise<T>): Promise<T> => {
        try {
          return await work;
        } catch (error) {
          throw toHttpError(error);
        }
      };

      internal.get("/boards/:boardId/objects", async (request) => {
        const { boardId } = boardParams.parse(request.params);
        return { objects: await run(service.getObjects(boardId)) };
      });

      internal.post("/boards/:boardId/objects", async (request) => {
        const { boardId } = boardParams.parse(request.params);
        const body = z
          .object({ input: createObjectSchema, actor, id: objectIdSchema.optional() })
          .parse(request.body);
        return { id: await run(service.createObject(boardId, body.input, body.actor, body.id)) };
      });

      internal.patch("/boards/:boardId/objects/:id", async (request) => {
        const { boardId, id } = itemParams.parse(request.params);
        const { patch } = z.object({ patch: patchObjectSchema }).parse(request.body);
        return { object: await run(service.updateObject(boardId, id, patch)) };
      });

      internal.delete("/boards/:boardId/objects/:id", async (request) => {
        const { boardId, id } = itemParams.parse(request.params);
        await run(service.deleteObject(boardId, id));
        return { ok: true };
      });

      internal.put("/boards/:boardId/title", async (request) => {
        const { boardId } = boardParams.parse(request.params);
        const { title } = z.object({ title: z.string().min(1).max(120) }).parse(request.body);
        await run(service.setTitle(boardId, title));
        return { ok: true };
      });

      internal.get("/boards/:boardId/comments", async (request) => {
        const { boardId } = boardParams.parse(request.params);
        return { comments: await run(service.getComments(boardId)) };
      });

      internal.post("/boards/:boardId/comments", async (request) => {
        const { boardId } = boardParams.parse(request.params);
        const body = z.object({ input: createCommentSchema, actor }).parse(request.body);
        return { comment: await run(service.addComment(boardId, body.input, body.actor)) };
      });

      internal.patch("/boards/:boardId/comments/:id", async (request) => {
        const { boardId, id } = itemParams.parse(request.params);
        const { resolved } = z.object({ resolved: z.boolean() }).parse(request.body);
        await run(service.setCommentResolved(boardId, id, resolved));
        return { ok: true };
      });

      internal.delete("/boards/:boardId/comments/:id", async (request) => {
        const { boardId, id } = itemParams.parse(request.params);
        await run(service.deleteComment(boardId, id));
        return { ok: true };
      });

      /** Someone's role changed, the board was archived, or it was deleted. */
      internal.post("/boards/:boardId/access-changed", async (request) => {
        const { boardId } = boardParams.parse(request.params);
        const { userId } = z.object({ userId: z.uuid().optional() }).parse(request.body ?? {});
        await refreshAccess(hocuspocus, db, boardId, userId);
        return { ok: true };
      });
    },
    { prefix: "/internal" },
  );
}
