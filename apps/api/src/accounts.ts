import { randomUUID } from "node:crypto";
import { Prisma, type Database } from "@mirro/database";
import type { Role } from "@mirro/schemas";

type Tx = Prisma.TransactionClient;

/** Every person starts with a workspace of their own. */
export async function createWorkspace(tx: Tx, ownerId: string, name: string) {
  return tx.workspace.create({
    data: { name, ownerId, members: { create: { userId: ownerId, role: "owner" } } },
  });
}

export async function createUserWithWorkspace(
  db: Database,
  input: { name: string; email: string; passwordHash: string | null; isGuest?: boolean },
) {
  return db.$transaction(async (tx) => {
    const user = await tx.user.create({ data: input });
    const workspace = await createWorkspace(tx, user.id, `${input.name}'s workspace`);
    return { user, workspace };
  });
}

export const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/** An address that can't receive mail and can't collide, for people without a sign-up. */
export const placeholderEmail = (kind: string) => `${kind}-${randomUUID()}@users.mirro.invalid`;

/** Four real users, one per role, sharing one new board. Used by POST /api/eval/session. */
export async function createEvaluationBoard(db: Database) {
  const roles: Role[] = ["owner", "editor", "commenter", "viewer"];
  // The ids are made here so that all rows can be inserted in a few statements.
  const users = roles.map((role) => ({
    id: randomUUID(),
    role,
    name: `Eval ${role[0]!.toUpperCase()}${role.slice(1)}`,
    email: placeholderEmail(`eval-${role}`),
  }));
  const owner = users[0]!;
  const boardId = randomUUID();
  const workspaceId = randomUUID();
  await db.$transaction([
    db.user.createMany({
      data: users.map(({ id, name, email }) => ({ id, name, email, isGuest: true })),
    }),
    db.workspace.create({
      data: {
        id: workspaceId,
        name: "Evaluation workspace",
        ownerId: owner.id,
        members: { create: { userId: owner.id, role: "owner" } },
      },
    }),
    db.board.create({
      data: { id: boardId, workspaceId, title: "Evaluation board", createdById: owner.id },
    }),
    db.boardMember.createMany({
      data: users.map(({ id, role }) => ({ boardId, userId: id, role })),
    }),
  ]);
  return { boardId, users };
}
