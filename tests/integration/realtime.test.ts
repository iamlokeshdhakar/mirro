import { createObject, deleteObjects, objectsOf, updateObject } from "@mirro/crdt";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { call, connect, newSession, startStack, sticky, until, type Stack } from "./harness.ts";

let stack: Stack;
beforeAll(async () => {
  stack = await startStack();
});
afterAll(() => stack.close());

const me = { id: "client", name: "Client" };
const note = (text: string) => ({ ...sticky(text), type: "sticky" as const });

describe("one document for the API and browsers", () => {
  it("shows an object made through the API in two open browsers", async () => {
    const { boardId, tokens } = await newSession(stack);
    const a = await connect(stack, boardId, tokens.owner);
    const b = await connect(stack, boardId, tokens.viewer);
    const { body } = await call(
      stack,
      tokens.editor,
      "POST",
      `/api/boards/${boardId}/objects`,
      sticky("from API"),
    );
    await until(() => a.objects().length === 1 && b.objects().length === 1);
    expect(a.objects()[0]).toMatchObject({ id: body.id, text: "from API" });
    expect(b.objects()).toEqual(a.objects());
    a.close();
    b.close();
  });

  it("returns an object made in a browser from GET", async () => {
    const { boardId, tokens } = await newSession(stack);
    const a = await connect(stack, boardId, tokens.editor);
    const id = createObject(a.doc, note("from browser"), me);
    await until(() => !a.provider.hasUnsyncedChanges);
    const { body } = await call(stack, tokens.viewer, "GET", `/api/boards/${boardId}/objects`);
    expect(body.objects).toMatchObject([{ id, text: "from browser" }]);
    a.close();
  });

  it("keeps all of 100 objects created at once by two users, and everyone agrees", async () => {
    const { boardId, tokens } = await newSession(stack);
    const path = `/api/boards/${boardId}/objects`;
    const a = await connect(stack, boardId, tokens.owner);
    const b = await connect(stack, boardId, tokens.editor);
    const results = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        call(stack, i % 2 ? tokens.owner : tokens.editor, "POST", path, sticky(`n${i}`)),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    const ids = new Set(results.map((r) => r.body.id));
    expect(ids.size).toBe(100);
    await until(() => a.objects().length === 100 && b.objects().length === 100);
    const { body } = await call(stack, tokens.viewer, "GET", path);
    expect(new Set(body.objects.map((o: any) => o.id))).toEqual(ids);
    expect(a.objects()).toEqual(b.objects());
    expect(a.objects()).toEqual(body.objects);
    a.close();
    b.close();
  });

  it("merges edits to different objects, properties and letters", async () => {
    const { boardId, tokens } = await newSession(stack);
    const a = await connect(stack, boardId, tokens.owner);
    const b = await connect(stack, boardId, tokens.editor);
    const one = createObject(a.doc, note("shared"), me);
    const two = createObject(a.doc, note("other"), me);
    await until(() => b.objects().length === 2);
    a.goOffline();
    updateObject(a.doc, one, { x: 500, text: "A shared" });
    updateObject(b.doc, one, { style: { fill: "#BFDBFE" }, text: "shared B" });
    updateObject(b.doc, two, { y: 900 });
    await a.goOnline();
    await until(
      () =>
        a.objects().find((o) => o.id === two)?.y === 900 &&
        b.objects().find((o) => o.id === one)?.x === 500,
    );
    expect(a.objects()).toEqual(b.objects());
    expect(a.objects().find((o) => o.id === one)).toMatchObject({
      x: 500,
      text: "A shared B",
      style: { fill: "#BFDBFE" },
    });
    a.close();
    b.close();
  });

  it("lets a deletion win over an edit made at the same time", async () => {
    const { boardId, tokens } = await newSession(stack);
    const a = await connect(stack, boardId, tokens.owner);
    const b = await connect(stack, boardId, tokens.editor);
    const id = createObject(a.doc, note("doomed"), me);
    await until(() => b.objects().length === 1);
    a.goOffline();
    updateObject(a.doc, id, { text: "still typing" });
    deleteObjects(b.doc, [id]);
    await a.goOnline();
    await until(() => a.objects().length === 0);
    expect(b.objects()).toEqual([]);
    a.close();
    b.close();
  });

  it("merges what two disconnected users did, including after a page reload", async () => {
    const { boardId, tokens } = await newSession(stack);
    const a = await connect(stack, boardId, tokens.owner);
    const b = await connect(stack, boardId, tokens.editor);
    a.goOffline();
    b.goOffline();
    createObject(a.doc, note("A offline"), me);
    createObject(b.doc, note("B offline"), me);
    // A reload: only the stored bytes survive, as they do in IndexedDB.
    const saved = Y.encodeStateAsUpdate(a.doc);
    a.close();
    const reloaded = new Y.Doc();
    Y.applyUpdate(reloaded, saved);
    await b.goOnline();
    const a2 = await connect(stack, boardId, tokens.owner, reloaded);
    await until(() => a2.objects().length === 2 && b.objects().length === 2);
    expect(a2.objects()).toEqual(b.objects());
    a2.close();
    b.close();
  });
});

describe("who may join and write", () => {
  it("ignores document changes from viewers and commenters", async () => {
    const { boardId, tokens } = await newSession(stack);
    const owner = await connect(stack, boardId, tokens.owner);
    const id = createObject(owner.doc, note("original"), me);
    for (const role of ["viewer", "commenter"] as const) {
      const guest = await connect(stack, boardId, tokens[role]);
      await until(() => guest.objects().length === 1);
      // Straight into the document, as a modified client would do it.
      createObject(guest.doc, note("sneaky"), me);
      updateObject(guest.doc, id, { text: "vandalised" });
      objectsOf(guest.doc).delete(id);
      await new Promise((resolve) => setTimeout(resolve, 150));
      guest.close();
    }
    const { body } = await call(stack, tokens.owner, "GET", `/api/boards/${boardId}/objects`);
    expect(body.objects).toMatchObject([{ id, text: "original" }]);
    owner.close();
  });

  it("refuses bad tokens, strangers and unknown boards before sending any content", async () => {
    const { boardId } = await newSession(stack);
    const stranger = await newSession(stack);
    await expect(connect(stack, boardId, "nonsense")).rejects.toThrow("unauthenticated");
    await expect(connect(stack, boardId, stranger.tokens.owner)).rejects.toThrow("forbidden");
    await expect(
      connect(stack, "00000000-0000-4000-8000-000000000000", stranger.tokens.owner),
    ).rejects.toThrow("not-found");
  });

  it("applies a changed role to someone who is already connected", async () => {
    const { boardId, tokens } = await newSession(stack);
    const path = `/api/boards/${boardId}`;
    const editor = await connect(stack, boardId, tokens.editor);
    const members = (await call(stack, tokens.owner, "GET", `${path}/members`)).body.members;
    const editorId = members.find((m: any) => m.role === "editor").userId;
    const change = await call(stack, tokens.owner, "PATCH", `${path}/members/${editorId}`, {
      role: "viewer",
    });
    expect(change.status).toBe(200);
    createObject(editor.doc, note("too late"), me);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect((await call(stack, tokens.owner, "GET", `${path}/objects`)).body.objects).toEqual([]);
    expect((await call(stack, tokens.editor, "POST", `${path}/objects`, sticky())).status).toBe(
      403,
    );
    editor.close();
  });

  it("takes presence names from the token, and clears them on disconnect", async () => {
    const { boardId, tokens } = await newSession(stack);
    const a = await connect(stack, boardId, tokens.owner);
    const b = await connect(stack, boardId, tokens.viewer);
    b.provider.setAwarenessField("user", { id: "fake", name: "The Boss" });
    b.provider.setAwarenessField("cursor", { x: 1, y: 2 });
    const seen = () => a.provider.awareness!.getStates().get(b.doc.clientID);
    await until(() => seen()?.["cursor"] !== undefined);
    expect(seen()!["user"]).toMatchObject({ name: "Eval Viewer", role: "viewer" });
    b.close();
    await until(() => seen() === undefined);
    a.close();
  });

  it("refuses a WebSocket opened by another website", async () => {
    const { WebSocket } = await import("ws");
    const socket = new WebSocket(stack.realtimeUrl, { origin: "https://evil.example" });
    await expect(
      new Promise((resolve, reject) => {
        socket.on("open", resolve);
        socket.on("error", reject);
      }),
    ).rejects.toThrow("403");
  });
});

describe("comments", () => {
  it("lets a commenter comment, live and with a name that can't be faked", async () => {
    const { boardId, tokens } = await newSession(stack);
    const path = `/api/boards/${boardId}/comments`;
    const viewer = await connect(stack, boardId, tokens.viewer);
    const added = await call(stack, tokens.commenter, "POST", path, {
      text: "Nice",
      authorName: "Fake",
    });
    expect(added.status).toBe(201);
    await until(() => viewer.doc.getMap("comments").size === 1);
    expect(viewer.doc.getMap("comments").get(added.body.comment.id)).toMatchObject({
      text: "Nice",
      authorName: "Eval Commenter",
    });
    expect((await call(stack, tokens.viewer, "POST", path, { text: "no" })).status).toBe(403);
    const other = await call(stack, tokens.owner, "POST", path, { text: "mine" });
    const denied = await call(
      stack,
      tokens.commenter,
      "DELETE",
      `${path}/${other.body.comment.id}`,
    );
    expect(denied.status).toBe(403);
    viewer.close();
  });
});
