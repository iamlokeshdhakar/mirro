import { issueToken } from "@mirro/auth";
import type { Role } from "@mirro/schemas";
import type { FastifyInstance } from "fastify";
import { createEvaluationBoard } from "../accounts.ts";
import type { AppContext } from "../context.ts";

/**
 * POST /api/eval/session: a new board and one user per role.
 *
 * Nothing about these users is special. They are ordinary rows with ordinary roles, and
 * their tokens are the same kind a browser session gets, checked by the same code.
 */
export function evalRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/api/eval/session", async (_request, reply) => {
    const { boardId, users } = await createEvaluationBoard(ctx.db);
    const ttl = ctx.env.EVAL_TOKEN_TTL_HOURS * 3600;
    const tokens = Object.fromEntries(
      await Promise.all(
        users.map(async (u) => [u.role, await issueToken(ctx.env.AUTH_SECRET, u, "api", ttl)]),
      ),
    ) as Record<Role, string>;
    return reply.status(201).send({
      board_id: boardId,
      owner_token: tokens.owner,
      editor_token: tokens.editor,
      commenter_token: tokens.commenter,
      viewer_token: tokens.viewer,
    });
  });
}
