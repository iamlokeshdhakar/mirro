import type { Database } from "@mirro/database";
import type { Role } from "@mirro/schemas";
import { z } from "zod";

export type BoardAccess =
  | { status: "not-found" }
  | { status: "no-access" }
  | { status: "ok"; role: Role; archived: boolean };

const uuid = z.uuid();

/**
 * The role of one user on one board. The API and the realtime service both ask here.
 *
 * A role given on the board itself wins over the one inherited from the workspace, even
 * when it is lower: that is how an owner limits a colleague on a single board.
 */
export async function getBoardAccess(
  db: Database,
  userId: string,
  boardId: string,
): Promise<BoardAccess> {
  if (!uuid.safeParse(boardId).success) return { status: "not-found" };
  const board = await db.board.findUnique({
    where: { id: boardId },
    select: {
      archivedAt: true,
      members: { where: { userId }, select: { role: true } },
      workspace: { select: { members: { where: { userId }, select: { role: true } } } },
    },
  });
  if (!board) return { status: "not-found" };
  const role = board.members[0]?.role ?? board.workspace.members[0]?.role;
  if (!role) return { status: "no-access" };
  return { status: "ok", role, archived: board.archivedAt !== null };
}
