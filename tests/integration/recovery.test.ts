import { createObject, readObjects, updateObject } from "@mirro/crdt";
import { appendUpdate, compactBoard, createDatabase, loadBoard } from "@mirro/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  call,
  connect,
  DATABASE_URL,
  newSession,
  startStack,
  sticky,
  until,
  type Stack,
} from "./harness.ts";

let stack: Stack;
beforeAll(async () => {
  stack = await startStack({ SNAPSHOT_EVERY_UPDATES: "1000" });
});
afterAll(() => stack.close());

const me = { id: "client", name: "Client" };
const note = (text: string) => ({ ...sticky(text), type: "sticky" as const });
const list = async (boardId: string, token: string) =>
  (await call(stack, token, "GET", `/api/boards/${boardId}/objects`)).body.objects;

describe("restarts", () => {
  it("has every object after a normal restart, and browsers reconnect by themselves", async () => {
    const { boardId, tokens } = await newSession(stack);
    const a = await connect(stack, boardId, tokens.owner);
    createObject(a.doc, note("from browser"), me);
    await call(stack, tokens.editor, "POST", `/api/boards/${boardId}/objects`, sticky("from API"));
    await until(() => a.objects().length === 2);

    await stack.stopRealtime();
    createObject(a.doc, note("while the server was down"), me);
    await stack.startRealtime();

    await until(async () => (await list(boardId, tokens.viewer)).length === 3);
    expect(await list(boardId, tokens.viewer)).toEqual(a.objects());
    a.close();
  });

  it("keeps everything the API accepted when the process is killed", async () => {
    const own = await startStack({}, { realtimeProcess: true });
    const { boardId, tokens } = await newSession(own);
    const path = `/api/boards/${boardId}/objects`;
    const accepted: string[] = [];
    let sent = 0;
    // Eight clients keep creating objects, and the process dies in the middle of it.
    const clients = Array.from({ length: 8 }, async () => {
      while (sent < 400) {
        const { status, body } = await call(own, tokens.owner, "POST", path, sticky(`n${sent++}`));
        if (status === 201) accepted.push(body.id);
      }
    });
    await until(() => accepted.length > 60);
    await own.killRealtime();
    const beforeRestart = accepted.length;
    await own.startRealtime();
    await Promise.all(clients);
    const { body } = await call(own, tokens.owner, "GET", path);
    const ids = new Set(body.objects.map((o: any) => o.id));
    expect(accepted.filter((id) => !ids.has(id))).toEqual([]);
    expect(accepted.length).toBeGreaterThan(beforeRestart);
    await own.close();
  });

  it("hides a short restart from API callers", async () => {
    const { boardId, tokens } = await newSession(stack);
    await stack.stopRealtime();
    const pending = call(
      stack,
      tokens.owner,
      "POST",
      `/api/boards/${boardId}/objects`,
      sticky("patient"),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    await stack.startRealtime();
    expect((await pending).status).toBe(201);
    expect(await list(boardId, tokens.owner)).toHaveLength(1);
  });
});

describe("snapshots", () => {
  async function storeUpdates(boardId: string, doc: Y.Doc, change: () => void) {
    const updates: Uint8Array[] = [];
    const collect = (u: Uint8Array) => updates.push(u);
    doc.on("update", collect);
    change();
    doc.off("update", collect);
    for (const update of updates) await appendUpdate(stack.db, boardId, update);
    return updates;
  }

  it("rebuilds a board from a snapshot plus later updates", async () => {
    const { boardId } = await newSession(stack);
    const doc = new Y.Doc();
    let first = "";
    await storeUpdates(boardId, doc, () => {
      first = createObject(doc, note("one"), me);
      for (let i = 0; i < 20; i++) updateObject(doc, first, { x: i });
    });
    expect(await compactBoard(stack.db, boardId)).toEqual({
      status: "done",
      version: 1,
      folded: 21,
    });
    expect(await stack.db.boardUpdate.count({ where: { boardId } })).toBe(0);

    await storeUpdates(boardId, doc, () => {
      updateObject(doc, first, { text: "one, edited" });
      createObject(doc, note("two"), me);
    });
    const recovered = await loadBoard(stack.db, boardId);
    expect(recovered.pendingUpdates).toBe(2);
    expect(readObjects(recovered.doc)).toEqual(readObjects(doc));
  });

  it("gives the same board when old updates are still there or stored twice", async () => {
    const { boardId } = await newSession(stack);
    const doc = new Y.Doc();
    const updates = await storeUpdates(boardId, doc, () => {
      const id = createObject(doc, note("one"), me);
      updateObject(doc, id, { text: "one more" });
    });
    await compactBoard(stack.db, boardId);
    // As after a crash between writing the snapshot and deleting what it contains.
    for (const update of [...updates, ...updates].reverse())
      await appendUpdate(stack.db, boardId, update);
    expect(readObjects((await loadBoard(stack.db, boardId)).doc)).toEqual(readObjects(doc));
    expect((await compactBoard(stack.db, boardId)).status).toBe("done");
    expect(readObjects((await loadBoard(stack.db, boardId)).doc)).toEqual(readObjects(doc));
  });

  it("loads around a damaged update and never compacts it away", async () => {
    const { boardId } = await newSession(stack);
    const doc = new Y.Doc();
    await storeUpdates(boardId, doc, () => createObject(doc, note("good"), me));
    await appendUpdate(stack.db, boardId, new Uint8Array([1, 200, 3, 77]));
    const recovered = await loadBoard(stack.db, boardId);
    expect(recovered.corruptIds).toHaveLength(1);
    expect(readObjects(recovered.doc)).toEqual(readObjects(doc));
    expect(await compactBoard(stack.db, boardId)).toEqual({
      status: "skipped",
      reason: "corrupt-updates",
    });
    expect(await stack.db.boardUpdate.count({ where: { boardId } })).toBe(2);
  });

  it("loses nothing while several processes save, compact and load at once", async () => {
    const { boardId } = await newSession(stack);
    const other = createDatabase(DATABASE_URL, 5);
    const doc = new Y.Doc();
    let created = 0;
    const seen: number[] = [];
    const writer = (async () => {
      for (let i = 0; i < 60; i++) {
        await storeUpdates(boardId, doc, () => createObject(doc, note(`n${i}`), me));
        created++;
      }
    })();
    const compacter = (async () => {
      while (created < 60) await compactBoard(other, boardId);
    })();
    const reader = (async () => {
      while (created < 60) {
        const before = created;
        const count = readObjects((await loadBoard(other, boardId)).doc).length;
        seen.push(count - before);
      }
    })();
    await Promise.all([writer, compacter, reader]);
    // Each load must contain at least what was stored before it started.
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0);
    expect(readObjects((await loadBoard(stack.db, boardId)).doc)).toHaveLength(60);
    await other.$disconnect();
  });

  it("compacts by itself during normal use", async () => {
    const small = await startStack({ SNAPSHOT_EVERY_UPDATES: "10" });
    const { boardId, tokens } = await newSession(small);
    for (let i = 0; i < 25; i++) {
      await call(small, tokens.owner, "POST", `/api/boards/${boardId}/objects`, sticky(`n${i}`));
    }
    await until(async () => (await small.db.boardUpdate.count({ where: { boardId } })) < 10);
    await small.stopRealtime();
    await small.startRealtime();
    const { body } = await call(small, tokens.owner, "GET", `/api/boards/${boardId}/objects`);
    expect(body.objects).toHaveLength(25);
    await small.close();
  });
});

describe("a database outage", () => {
  it("never confirms an unsaved change, and saves it once the database is back", async () => {
    const { boardId, tokens } = await newSession(stack);
    const path = `/api/boards/${boardId}/objects`;
    await call(stack, tokens.owner, "POST", path, sticky("before"));
    // Makes inserts into this one table fail, as they would with a full disk.
    await stack.db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION fail_insert() RETURNS trigger AS
      $$ BEGIN RAISE EXCEPTION 'disk full'; END $$ LANGUAGE plpgsql`);
    await stack.db.$executeRawUnsafe(`CREATE TRIGGER outage BEFORE INSERT ON board_updates
      FOR EACH ROW WHEN (NEW.board_id = '${boardId}') EXECUTE FUNCTION fail_insert()`);
    try {
      const failed = await call(stack, tokens.owner, "POST", path, sticky("during"));
      expect(failed.status).toBe(503);
      expect(failed.body.error.code).toBe("not_stored");
    } finally {
      await stack.db.$executeRawUnsafe("DROP TRIGGER outage ON board_updates");
    }
    await until(async () => readObjects((await loadBoard(stack.db, boardId)).doc).length === 2);
  });
});
