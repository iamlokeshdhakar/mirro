import { HttpError } from "@mirro/config";
import { addMemberSchema, changeRoleSchema, nameSchema, type Role } from "@mirro/schemas";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { createWorkspace } from "../accounts.ts";
import { requireUser, type AppContext } from "../context.ts";

const params = z.object({ workspaceId: z.uuid() });

async function requireWorkspace(ctx: AppContext, request: FastifyRequest, ownerOnly = false) {
  const user = await requireUser(ctx, request);
  const { workspaceId } = params.parse(request.params);
  const membership = await ctx.db.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: user.id } },
  });
  if (!membership) throw new HttpError(404, "workspace_not_found", "This workspace doesn't exist");
  if (ownerOnly && membership.role !== "owner") {
    throw new HttpError(403, "forbidden", "Only a workspace owner can do this");
  }
  return { user, workspaceId, role: membership.role as Role };
}

export function workspaceRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Tells connected browsers about it: a workspace role reaches every board inside. */
  async function announceRoleChange(request: FastifyRequest, workspaceId: string, userId: string) {
    const boards = await ctx.db.board.findMany({ where: { workspaceId }, select: { id: true } });
    const results = await Promise.allSettled(
      boards.map((board) => ctx.realtime.accessChanged(board.id, userId)),
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0)
      request.log.warn({ workspaceId, failed }, "role change not announced everywhere");
  }

  app.get("/api/workspaces", async (request) => {
    const user = await requireUser(ctx, request);
    const memberships = await ctx.db.workspaceMember.findMany({
      where: { userId: user.id },
      include: { workspace: true },
      orderBy: { joinedAt: "asc" },
    });
    return {
      workspaces: memberships.map((m) => ({
        id: m.workspace.id,
        name: m.workspace.name,
        role: m.role,
      })),
    };
  });

  app.post("/api/workspaces", async (request, reply) => {
    const user = await requireUser(ctx, request);
    const { name } = nameSchema.parse(request.body);
    const workspace = await ctx.db.$transaction((tx) => createWorkspace(tx, user.id, name));
    return reply
      .status(201)
      .send({ workspace: { id: workspace.id, name: workspace.name, role: "owner" } });
  });

  app.patch("/api/workspaces/:workspaceId", async (request) => {
    const { workspaceId, role } = await requireWorkspace(ctx, request, true);
    const { name } = nameSchema.parse(request.body);
    await ctx.db.workspace.update({ where: { id: workspaceId }, data: { name } });
    return { workspace: { id: workspaceId, name, role } };
  });

  app.get("/api/workspaces/:workspaceId/members", async (request) => {
    const { workspaceId } = await requireWorkspace(ctx, request);
    const members = await ctx.db.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: true },
      orderBy: { joinedAt: "asc" },
    });
    return {
      members: members.map((m) => ({
        userId: m.userId,
        name: m.user.name,
        email: m.user.email,
        role: m.role,
        inherited: false,
      })),
    };
  });

  app.post("/api/workspaces/:workspaceId/members", async (request, reply) => {
    const { workspaceId } = await requireWorkspace(ctx, request, true);
    const { email, role } = addMemberSchema.parse(request.body);
    const person = await ctx.db.user.findUnique({ where: { email } });
    if (!person)
      throw new HttpError(404, "user_not_found", "Nobody has signed up with this email yet");
    const exists = await ctx.db.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: person.id } },
    });
    if (exists) throw new HttpError(409, "already_member", "This person is already a member");
    await ctx.db.workspaceMember.create({ data: { workspaceId, userId: person.id, role } });
    return reply.status(201).send({
      member: { userId: person.id, name: person.name, email: person.email, role, inherited: false },
    });
  });

  app.patch("/api/workspaces/:workspaceId/members/:userId", async (request) => {
    const { workspaceId } = await requireWorkspace(ctx, request, true);
    const { userId } = z.object({ userId: z.uuid() }).parse(request.params);
    const { role } = changeRoleSchema.parse(request.body);
    await keepAnOwner(ctx, workspaceId, userId, role);
    await announceRoleChange(request, workspaceId, userId);
    return { ok: true };
  });

  app.delete("/api/workspaces/:workspaceId/members/:userId", async (request, reply) => {
    const { workspaceId } = await requireWorkspace(ctx, request, true);
    const { userId } = z.object({ userId: z.uuid() }).parse(request.params);
    await keepAnOwner(ctx, workspaceId, userId, null);
    await announceRoleChange(request, workspaceId, userId);
    return reply.status(204).send();
  });
}

/** Changes or removes a member, unless that would leave the workspace without an owner. */
async function keepAnOwner(
  ctx: AppContext,
  workspaceId: string,
  userId: string,
  role: Role | null,
) {
  await ctx.db.$transaction(async (tx) => {
    // Locks the owner rows, so two owners can't demote each other at the same moment.
    const owners = await tx.$queryRaw<{ user_id: string }[]>`
      SELECT user_id FROM workspace_members
      WHERE workspace_id = ${workspaceId}::uuid AND role = 'owner' FOR UPDATE`;
    if (role !== "owner" && owners.length === 1 && owners[0]!.user_id === userId) {
      throw new HttpError(409, "last_owner", "A workspace needs at least one owner");
    }
    const where = { workspaceId, userId };
    const { count } =
      role === null
        ? await tx.workspaceMember.deleteMany({ where })
        : await tx.workspaceMember.updateMany({ where, data: { role } });
    if (count === 0) throw new HttpError(404, "member_not_found", "This person isn't a member");
  });
}
