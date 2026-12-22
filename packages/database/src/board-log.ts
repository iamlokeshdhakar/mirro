import { recoverDocument, sameState, type Recovered } from "@mirro/crdt";
import * as Y from "yjs";
import type { PrismaClient } from "./generated/client.ts";

const KEPT_SNAPSHOTS = 2;

/** Prisma types byte columns with this narrower buffer type. */
export const toBytes = (data: Uint8Array) => new Uint8Array(data);

export async function appendUpdate(db: PrismaClient, boardId: string, update: Uint8Array) {
  await db.boardUpdate.create({
    data: { boardId, updateBinary: toBytes(update) },
    select: { id: true },
  });
}

/**
 * Loads a board: newest snapshot, plus every update still in the log.
 *
 * Both reads must see the same moment in time, hence RepeatableRead. Otherwise a
 * compaction could finish between them: we would hold the old snapshot, find the log
 * already emptied, and lose everything in between.
 */
export async function loadBoard(
  db: PrismaClient,
  boardId: string,
): Promise<Recovered & { pendingUpdates: number }> {
  const { snapshot, updates } = await db.$transaction(
    async (tx) => ({
      snapshot: await tx.boardSnapshot.findFirst({
        where: { boardId },
        orderBy: { documentVersion: "desc" },
      }),
      updates: await tx.boardUpdate.findMany({ where: { boardId }, orderBy: { id: "asc" } }),
    }),
    { isolationLevel: "RepeatableRead" },
  );
  const recovered = recoverDocument(
    snapshot?.snapshotBinary ?? null,
    updates.map((u) => ({ id: u.id, data: u.updateBinary })),
  );
  return { ...recovered, pendingUpdates: updates.length };
}

export type CompactionResult =
  | { status: "done"; version: number; folded: number }
  | { status: "skipped"; reason: "nothing-to-fold" | "already-running" | "corrupt-updates" };

/**
 * Folds the update log of one board into a new snapshot.
 *
 * 1. Write the snapshot and commit.
 * 2. Read it back and check that it equals the state it was made from.
 * 3. Only then delete the updates it contains.
 *
 * It works from the database, not from the document in memory, so what is deleted is
 * exactly what was read. Updates are deleted by id and not by "everything up to N",
 * because an insert with a lower id can commit later than one with a higher id.
 */
export async function compactBoard(db: PrismaClient, boardId: string): Promise<CompactionResult> {
  const written = await db.$transaction(
    async (tx) => {
      // One compaction per board at a time, across all processes.
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${boardId}, 0)) AS locked`;
      if (!lock?.locked) return { skipped: "already-running" as const };

      const previous = await tx.boardSnapshot.findFirst({
        where: { boardId },
        orderBy: { documentVersion: "desc" },
      });
      const updates = await tx.boardUpdate.findMany({ where: { boardId }, orderBy: { id: "asc" } });
      if (updates.length === 0) return { skipped: "nothing-to-fold" as const };

      const { doc, corruptIds, hasGaps } = recoverDocument(
        previous?.snapshotBinary ?? null,
        updates.map((u) => ({ id: u.id, data: u.updateBinary })),
      );
      // Keep damaged rows for inspection instead of folding around them.
      if (corruptIds.length > 0 || hasGaps) return { skipped: "corrupt-updates" as const };

      const state = Y.encodeStateAsUpdate(doc);
      doc.destroy();
      const snapshot = await tx.boardSnapshot.create({
        data: {
          boardId,
          snapshotBinary: toBytes(state),
          documentVersion: (previous?.documentVersion ?? 0) + 1,
        },
        select: { id: true, documentVersion: true },
      });
      return { snapshot, state, updateIds: updates.map((u) => u.id) };
    },
    { isolationLevel: "RepeatableRead", timeout: 30_000 },
  );
  if ("skipped" in written) return { status: "skipped", reason: written.skipped! };

  const { snapshot, state, updateIds } = written;
  const stored = await db.boardSnapshot.findUnique({ where: { id: snapshot.id } });
  if (!stored || !sameState(stored.snapshotBinary, state)) {
    await db.boardSnapshot.deleteMany({ where: { id: snapshot.id } });
    throw new Error(`Snapshot ${snapshot.id} of board ${boardId} failed verification`);
  }

  await db.$transaction([
    db.boardUpdate.deleteMany({ where: { boardId, id: { in: updateIds } } }),
    db.boardSnapshot.deleteMany({
      where: { boardId, documentVersion: { lte: snapshot.documentVersion - KEPT_SNAPSHOTS } },
    }),
  ]);
  return { status: "done", version: snapshot.documentVersion, folded: updateIds.length };
}
