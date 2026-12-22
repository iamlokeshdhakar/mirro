import { createHash, randomBytes } from "node:crypto";
import { issueToken } from "@mirro/auth";
import { HttpError } from "@mirro/config";
import type { Prisma } from "@mirro/database";
import {
  addMemberSchema,
  can,
  changeRoleSchema,
  createBoardSchema,
  createCommentSchema,
  createInviteSchema,
  updateBoardSchema,
  type BoardView,
  type MemberView,
  type Role,
} from "@mirro/schemas";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { recordActivity, requireBoard, requireUser, type AppContext } from "../context.ts";

const REALTIME_TOKEN_TTL_SECONDS = 300;
const INVITE_TTL_DAYS = 30;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const forUser = (userId: string) =>
  ({
    workspace: { include: { members: { where: { userId }, select: { role: true } } } },
    members: { where: { userId }, select: { role: true } },
  }) satisfies Prisma.BoardInclude;
type LoadedBoard = Prisma.BoardGetPayload<{ include: ReturnType<typeof forUser> }>;

function toView(board: LoadedBoard): BoardView {
  // Callers only load boards this user can reach, so one of the two is always there.
  const role = board.members[0]?.role ?? board.workspace.members[0]?.role ?? "viewer";
  return {
    id: board.id,
    workspaceId: board.workspaceId,
    workspaceName: board.workspace.name,
    title: board.title,
    role,
    createdAt: board.createdAt.toISOString(),
    updatedAt: board.updatedAt.toISOString(),
    archivedAt: board.archivedAt?.toISOString() ?? null,
  };
}

export function boardRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, realtime } = ctx;

  const loadView = async (boardId: string, userId: string) =>
    toView(await db.board.findUniqueOrThrow({ where: { id: boardId }, include: forUser(userId) }));

  app.get("/api/boards", async (request) => {
    const user = await requireUser(ctx, request);
    const query = z
      .object({
        workspaceId: z.uuid().optional(),
        search: z.string().max(120).optional(),
        archived: z.enum(["true", "false"]).default("false"),
      })
      .parse(request.query);
    const boards = await db.board.findMany({
      where: {
        OR: [
          { members: { some: { userId: user.id } } },
          { workspace: { members: { some: { userId: user.id } } } },
        ],
        archivedAt: query.archived === "true" ? { not: null } : null,
        ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
        ...(query.search ? { title: { contains: query.search, mode: "insensitive" } } : {}),
      },
      include: forUser(user.id),
      orderBy: { updatedAt: "desc" },
      take: 200,
    });
    return { boards: boards.map(toView) };
  });

  app.post("/api/boards", async (request, reply) => {
    const user = await requireUser(ctx, request);
    const { workspaceId, title } = createBoardSchema.parse(request.body);
    const membership = await db.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
    });
    if (!membership)
      throw new HttpError(404, "workspace_not_found", "This workspace doesn't exist");
    if (!can(membership.role, "board:edit")) {
      throw new HttpError(403, "forbidden", `The ${membership.role} role can't create boards here`);
    }
    // Whoever makes a board owns it, whatever their role in the workspace is.
    const board = await db.board.create({
      data: {
        workspaceId,
        title,
        createdById: user.id,
        members: { create: { userId: user.id, role: "owner" } },
      },
    });
    recordActivity(ctx, request, board.id, user.id, "board.created");
    return reply.status(201).send({ board: await loadView(board.id, user.id) });
  });

  app.get("/api/boards/:boardId", async (request) => {
    const { boardId, user } = await requireBoard(ctx, request, "board:read");
    return { board: await loadView(boardId, user.id) };
  });

  /** What a browser needs to open the live connection. The page asks again on every reconnect. */
  app.post("/api/boards/:boardId/realtime-token", async (request) => {
    const { user } = await requireBoard(ctx, request, "board:read");
    return {
      token: await issueToken(ctx.env.AUTH_SECRET, user, "realtime", REALTIME_TOKEN_TTL_SECONDS),
      url: ctx.env.PUBLIC_REALTIME_URL,
    };
  });

  app.patch("/api/boards/:boardId", async (request) => {
    const input = updateBoardSchema.parse(request.body);
    const caller = await requireBoard(
      ctx,
      request,
      input.archived === undefined ? "board:edit" : "board:manage",
    );
    const { boardId, user } = caller;
    if (input.title !== undefined) {
      // The document holds the title. The row is only a copy for the dashboard's list.
      await realtime.setTitle(boardId, input.title);
      await db.board.update({ where: { id: boardId }, data: { title: input.title } });
      recordActivity(ctx, request, boardId, user.id, "board.renamed");
    }
    if (input.archived !== undefined) {
      await db.board.update({
        where: { id: boardId },
        data: { archivedAt: input.archived ? new Date() : null },
      });
      await realtime.accessChanged(boardId);
      recordActivity(
        ctx,
        request,
        boardId,
        user.id,
        input.archived ? "board.archived" : "board.restored",
      );
    }
    return { board: await loadView(boardId, user.id) };
  });

  app.delete("/api/boards/:boardId", async (request, reply) => {
    const { boardId } = await requireBoard(ctx, request, "board:manage");
    await db.board.delete({ where: { id: boardId } });
    // The row is gone, so this closes everybody's connection.
    await realtime
      .accessChanged(boardId)
      .catch((err: unknown) =>
        request.log.warn({ err, boardId }, "deleted board still open in browsers"),
      );
    return reply.status(204).send();
  });

  app.get("/api/boards/:boardId/activity", async (request) => {
    const { boardId } = await requireBoard(ctx, request, "board:read");
    const rows = await db.boardActivity.findMany({
      where: { boardId },
      include: { user: { select: { name: true } } },
      orderBy: { id: "desc" },
      take: 50,
    });
    return {
      activity: rows.map((r) => ({
        id: r.id.toString(),
        action: r.action,
        userName: r.user?.name ?? null,
        metadata: r.metadata,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  });

  // --- Members -----------------------------------------------------------------------

  app.get("/api/boards/:boardId/members", async (request) => {
    const { boardId } = await requireBoard(ctx, request, "board:read");
    const board = await db.board.findUniqueOrThrow({
      where: { id: boardId },
      include: {
        members: { include: { user: true }, orderBy: { createdAt: "asc" } },
        workspace: {
          include: { members: { include: { user: true }, orderBy: { joinedAt: "asc" } } },
        },
      },
    });
    const members = new Map<string, MemberView>();
    const add = (
      m: { user: { id: string; name: string; email: string }; role: Role },
      inherited: boolean,
    ) =>
      members.set(m.user.id, {
        userId: m.user.id,
        name: m.user.name,
        email: m.user.email,
        role: m.role,
        inherited,
      });
    board.workspace.members.forEach((m) => add(m, true));
    board.members.forEach((m) => add(m, false)); // a role on the board wins
    return { members: [...members.values()] };
  });

  app.post("/api/boards/:boardId/members", async (request, reply) => {
    const { boardId, user } = await requireBoard(ctx, request, "board:manage");
    const { email, role } = addMemberSchema.parse(request.body);
    const person = await db.user.findUnique({ where: { email } });
    if (!person) {
      throw new HttpError(
        404,
        "user_not_found",
        "Nobody has signed up with this email yet. Send them a share link instead.",
      );
    }
    await setBoardRole(boardId, person.id, role);
    recordActivity(ctx, request, boardId, user.id, "member.added", { userId: person.id, role });
    return reply.status(201).send({
      member: { userId: person.id, name: person.name, email: person.email, role, inherited: false },
    });
  });

  app.patch("/api/boards/:boardId/members/:userId", async (request) => {
    const { boardId, user } = await requireBoard(ctx, request, "board:manage");
    const { userId } = z.object({ userId: z.uuid() }).parse(request.params);
    const { role } = changeRoleSchema.parse(request.body);
    if (!(await db.user.findUnique({ where: { id: userId }, select: { id: true } }))) {
      throw new HttpError(404, "user_not_found", "This person doesn't exist");
    }
    await setBoardRole(boardId, userId, role);
    recordActivity(ctx, request, boardId, user.id, "member.role_changed", { userId, role });
    return { ok: true };
  });

  app.delete("/api/boards/:boardId/members/:userId", async (request, reply) => {
    const { boardId, user } = await requireBoard(ctx, request, "board:manage");
    const { userId } = z.object({ userId: z.uuid() }).parse(request.params);
    await setBoardRole(boardId, userId, null);
    recordActivity(ctx, request, boardId, user.id, "member.removed", { userId });
    return reply.status(204).send();
  });

  /** Sets or removes a role on one board, unless that would leave the board without an owner. */
  async function setBoardRole(boardId: string, userId: string, role: Role | null) {
    await db.$transaction(async (tx) => {
      // Locks the board row, so two owners can't demote each other at the same moment.
      const [board] = await tx.$queryRaw<{ workspace_id: string }[]>`
        SELECT workspace_id FROM boards WHERE id = ${boardId}::uuid FOR UPDATE`;
      if (!board) throw new HttpError(404, "board_not_found", "This board doesn't exist");
      if (role === null) {
        const { count } = await tx.boardMember.deleteMany({ where: { boardId, userId } });
        if (count === 0) {
          throw new HttpError(
            404,
            "member_not_found",
            "This person has no role on this board. Change it in the workspace.",
          );
        }
      } else {
        await tx.boardMember.upsert({
          where: { boardId_userId: { boardId, userId } },
          create: { boardId, userId, role },
          update: { role },
        });
      }
      const [own, inherited] = await Promise.all([
        tx.boardMember.findMany({ where: { boardId } }),
        tx.workspaceMember.findMany({ where: { workspaceId: board.workspace_id, role: "owner" } }),
      ]);
      const overridden = new Set(own.map((m) => m.userId));
      const hasOwner =
        own.some((m) => m.role === "owner") || inherited.some((m) => !overridden.has(m.userId));
      if (!hasOwner) throw new HttpError(409, "last_owner", "A board needs at least one owner");
    });
    await realtime.accessChanged(boardId, userId);
  }

  // --- Share links -------------------------------------------------------------------

  app.post("/api/boards/:boardId/invites", async (request, reply) => {
    const { boardId, user } = await requireBoard(ctx, request, "board:manage");
    const { role } = createInviteSchema.parse(request.body);
    const token = randomBytes(24).toString("base64url");
    const invite = await db.boardInvite.create({
      data: {
        boardId,
        role,
        tokenHash: hashToken(token),
        createdById: user.id,
        expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000),
      },
    });
    recordActivity(ctx, request, boardId, user.id, "invite.created", { role });
    // The only time the token is shown. Only its hash is stored.
    return reply
      .status(201)
      .send({ invite: { id: invite.id, role, token, expiresAt: invite.expiresAt.toISOString() } });
  });

  app.delete("/api/boards/:boardId/invites", async (request, reply) => {
    const { boardId, user } = await requireBoard(ctx, request, "board:manage");
    await db.boardInvite.updateMany({
      where: { boardId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    recordActivity(ctx, request, boardId, user.id, "invite.revoked_all");
    return reply.status(204).send();
  });

  app.post("/api/invites/accept", async (request) => {
    const user = await requireUser(ctx, request);
    const { token } = z.object({ token: z.string().min(1).max(200) }).parse(request.body);
    const invite = await db.boardInvite.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { board: { include: forUser(user.id) } },
    });
    if (!invite || invite.revokedAt || invite.expiresAt < new Date()) {
      throw new HttpError(404, "invite_not_found", "This link has expired or was turned off");
    }
    const { board } = invite;
    // Opening a link must never lower the role somebody already has.
    if (!board.members[0] && !board.workspace.members[0]) {
      await db.boardMember.createMany({
        data: { boardId: board.id, userId: user.id, role: invite.role },
        skipDuplicates: true,
      });
      recordActivity(ctx, request, board.id, user.id, "member.joined", { role: invite.role });
    }
    return { boardId: board.id };
  });

  // --- Comments ----------------------------------------------------------------------
  // Commenters may not write to the document, because the content of a Yjs update can't be
  // checked against a role. So comments of every role come through here, and the server
  // writes them into the document with the author taken from the token.

  app.get("/api/boards/:boardId/comments", async (request) => {
    const { boardId } = await requireBoard(ctx, request, "board:read");
    return { comments: await realtime.getComments(boardId) };
  });

  app.post("/api/boards/:boardId/comments", async (request, reply) => {
    const { boardId, user } = await requireBoard(ctx, request, "board:comment");
    const comment = await realtime.addComment(
      boardId,
      createCommentSchema.parse(request.body),
      user,
    );
    return reply.status(201).send({ comment });
  });

  const requireOwnComment = async (
    boardId: string,
    commentId: string,
    caller: { user: { id: string }; role: Role },
  ) => {
    const comment = (await realtime.getComments(boardId)).find((c) => c.id === commentId);
    if (!comment) throw new HttpError(404, "comment_not_found", "This comment doesn't exist");
    if (comment.authorId !== caller.user.id && !can(caller.role, "board:edit")) {
      throw new HttpError(403, "forbidden", "You can only change your own comments");
    }
  };
  const commentId = (params: unknown) => z.object({ id: z.uuid() }).parse(params).id;

  app.patch("/api/boards/:boardId/comments/:id", async (request) => {
    const caller = await requireBoard(ctx, request, "board:comment");
    const id = commentId(request.params);
    const { resolved } = z.object({ resolved: z.boolean() }).parse(request.body);
    await requireOwnComment(caller.boardId, id, caller);
    await realtime.setCommentResolved(caller.boardId, id, resolved);
    return { ok: true };
  });

  app.delete("/api/boards/:boardId/comments/:id", async (request, reply) => {
    const caller = await requireBoard(ctx, request, "board:comment");
    const id = commentId(request.params);
    await requireOwnComment(caller.boardId, id, caller);
    await realtime.deleteComment(caller.boardId, id);
    return reply.status(204).send();
  });
}
