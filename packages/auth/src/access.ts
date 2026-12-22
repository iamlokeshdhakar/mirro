import type { Database } from "@mirro/database";
import type { Role } from "@mirro/schemas";
import { z } from "zod";

export type BoardAccess =
  | { status: "not-found" }
  | { status: "no-access" }
  | { status: "ok"; role: Role; archived: boolean };

const uuid = z.uuid();

/** Lookups that are on their way to the database right now. */
const running = new WeakMap<Database, Map<string, Promise<BoardAccess>>>();

/**
 * The role of one user on one board. The API and the realtime service both ask here.
 *
 * Every request needs this answer, so it costs one trip to the database and not one for each
 * table. Requests that ask the same at the same moment share the trip. Nothing is kept after
 * the answer: a role that was taken away is gone for the next request.
 */
export function getBoardAccess(
  db: Database,
  userId: string,
  boardId: string,
): Promise<BoardAccess> {
  if (!uuid.safeParse(boardId).success) return Promise.resolve({ status: "not-found" });
  const lookups = running.get(db) ?? new Map<string, Promise<BoardAccess>>();
  running.set(db, lookups);
  const key = `${userId} ${boardId}`;
  let lookup = lookups.get(key);
  if (!lookup) {
    lookup = findAccess(db, userId, boardId).finally(() => lookups.delete(key));
    lookups.set(key, lookup);
  }
  return lookup;
}

/**
 * A role given on the board itself wins over the one inherited from the workspace, even
 * when it is lower: that is how an owner limits a colleague on a single board.
 */
async function findAccess(db: Database, userId: string, boardId: string): Promise<BoardAccess> {
  const [board] = await db.$queryRaw<{ role: Role | null; archived: boolean }[]>`
    SELECT COALESCE(bm.role, wm.role)::text AS role, b.archived_at IS NOT NULL AS archived
    FROM boards b
    LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ${userId}::uuid
    LEFT JOIN workspace_members wm
      ON wm.workspace_id = b.workspace_id AND wm.user_id = ${userId}::uuid
    WHERE b.id = ${boardId}::uuid`;
  if (!board) return { status: "not-found" };
  if (!board.role) return { status: "no-access" };
  return { status: "ok", role: board.role, archived: board.archived };
}
