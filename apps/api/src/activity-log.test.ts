import type { Database } from "@mirro/database";
import { expect, it } from "vitest";
import { ActivityLog } from "./activity-log.ts";

/** Stands in for the table. Refuses a write with a row of a deleted board, like the real one. */
function fakeTable() {
  const writes: string[][] = [];
  const createMany = async ({ data }: { data: { boardId: string } | { boardId: string }[] }) => {
    const rows = [data].flat();
    if (rows.some((row) => row.boardId === "deleted")) throw new Error("foreign key");
    writes.push(rows.map((row) => row.boardId));
  };
  return { writes, db: { boardActivity: { createMany } } as unknown as Database };
}

it("writes what comes in during a write together, and loses nothing at the end", async () => {
  const { writes, db } = fakeTable();
  const log = new ActivityLog(db, { warn: () => {} });
  for (let i = 0; i < 100; i++) log.record(`b${i}`, "ana", "object.created");
  await log.close();
  expect(writes.map((rows) => rows.length)).toEqual([1, 99]);
  log.record("later", "ana", "object.created");
  await log.close();
  expect(writes.at(-1)).toEqual(["later"]);
});

it("keeps the other rows when one can't be written", async () => {
  const { writes, db } = fakeTable();
  const warnings: unknown[] = [];
  const log = new ActivityLog(db, { warn: (what: unknown) => void warnings.push(what) });
  for (const board of ["first", "a", "deleted", "b"]) log.record(board, "ana", "object.created");
  await log.close();
  expect(writes.flat()).toEqual(["first", "a", "b"]);
  expect(warnings).toHaveLength(1);
});
