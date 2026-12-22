import { getBoardAccess, readToken, type TokenUser } from "@mirro/auth";
import { HttpError, type ApiEnv } from "@mirro/config";
import type { Database, Prisma } from "@mirro/database";
import { can, type BoardAction, type Role } from "@mirro/schemas";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { AiQueue } from "./ai-queue.ts";
import type { RealtimeClient } from "./realtime-client.ts";

export const SESSION_COOKIE = "mirro_session";

/** Everything a route needs. Passed in, so tests can build an API without globals. */
export interface AppContext {
  env: ApiEnv;
  db: Database;
  realtime: RealtimeClient;
  aiQueue: AiQueue;
}

/**
 * Who is calling: a Bearer token, or the browser's session cookie. Both carry the same kind
 * of token and take the same path from here, evaluation tokens included.
 */
export async function requireUser(ctx: AppContext, request: FastifyRequest): Promise<TokenUser> {
  const header = request.headers.authorization;
  const bearer = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  // A header that is present but unusable is an error, not a reason to try the cookie.
  const token = header === undefined ? request.cookies[SESSION_COOKIE] : bearer;
  const user = token ? await readToken(ctx.env.AUTH_SECRET, token, ["api"]) : null;
  if (!user) {
    throw new HttpError(
      401,
      "unauthenticated",
      "Sign in, or send a valid token as a Bearer header",
    );
  }
  return user;
}

export interface BoardCaller {
  user: TokenUser;
  role: Role;
  boardId: string;
}

/** The gate in front of every board route: signed in, board exists, role allows the action. */
export async function requireBoard(
  ctx: AppContext,
  request: FastifyRequest,
  action: BoardAction,
): Promise<BoardCaller> {
  const user = await requireUser(ctx, request);
  const { boardId } = z.object({ boardId: z.string() }).parse(request.params);
  const access = await getBoardAccess(ctx.db, user.id, boardId);
  if (access.status === "not-found") {
    throw new HttpError(404, "board_not_found", "This board doesn't exist");
  }
  if (access.status === "no-access") {
    throw new HttpError(403, "forbidden", "You don't have access to this board");
  }
  if (!can(access.role, action)) {
    const what = action.replace("board:", "").replace("-", " ");
    throw new HttpError(403, "forbidden", `The ${access.role} role can't ${what} this board`);
  }
  if (access.archived && action !== "board:read" && action !== "board:manage") {
    throw new HttpError(
      409,
      "board_archived",
      "This board is archived. Restore it to make changes.",
    );
  }
  return { user, role: access.role, boardId };
}

/** The audit trail. A failure here is logged and never undoes what the user did. */
export function recordActivity(
  ctx: AppContext,
  request: FastifyRequest,
  boardId: string,
  userId: string,
  action: string,
  metadata: Prisma.InputJsonObject = {},
) {
  ctx.db.boardActivity
    .create({ data: { boardId, userId, action, metadata }, select: { id: true } })
    .catch((err: unknown) => request.log.warn({ err, boardId, action }, "activity not recorded"));
}
