import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, newSession, startStack, sticky, type Session, type Stack } from "./harness.ts";

let stack: Stack;
let session: Session;
const objectsPath = () => `/api/boards/${session.boardId}/objects`;

beforeAll(async () => {
  stack = await startStack();
  session = await newSession(stack);
});
afterAll(() => stack.close());

describe("evaluation API contract", () => {
  it("creates a session with exactly the documented fields", async () => {
    const { status, body } = await call(stack, null, "POST", "/api/eval/session");
    expect(status).toBe(201);
    expect(Object.keys(body).sort()).toEqual([
      "board_id",
      "commenter_token",
      "editor_token",
      "owner_token",
      "viewer_token",
    ]);
    const list = await call(
      stack,
      body.viewer_token,
      "GET",
      `/api/boards/${body.board_id}/objects`,
    );
    expect(list).toEqual({ status: 200, body: { objects: [] } });
  });

  it("creates, lists and updates an object, and stores it", async () => {
    const created = await call(stack, session.tokens.owner, "POST", objectsPath(), {
      type: "sticky",
      x: 100,
      y: 100,
      w: 200,
      h: 150,
      text: "New sticky note",
    });
    expect(created.status).toBe(201);
    expect(Object.keys(created.body)).toEqual(["id"]);

    const patched = await call(
      stack,
      session.tokens.editor,
      "PATCH",
      `${objectsPath()}/${created.body.id}`,
      {
        x: 250,
        y: 180,
        text: "Updated content",
      },
    );
    expect(patched.status).toBe(200);

    const { body } = await call(stack, session.tokens.viewer, "GET", objectsPath());
    expect(body.objects.find((o: any) => o.id === created.body.id)).toMatchObject({
      type: "sticky",
      x: 250,
      y: 180,
      w: 200,
      h: 150,
      text: "Updated content",
    });
    const rows = await stack.db.boardUpdate.count({ where: { boardId: session.boardId } });
    expect(rows).toBeGreaterThan(0);
  });

  it("accepts all six object types", async () => {
    for (const type of ["sticky", "rect", "ellipse", "text", "connector", "frame"]) {
      const { status } = await call(stack, session.tokens.editor, "POST", objectsPath(), {
        ...sticky(),
        type,
      });
      expect(status, type).toBe(201);
    }
  });

  it("returns every board role the right to read, and nobody else", async () => {
    for (const token of Object.values(session.tokens)) {
      expect((await call(stack, token, "GET", objectsPath())).status).toBe(200);
    }
    const stranger = await newSession(stack);
    expect((await call(stack, stranger.tokens.owner, "GET", objectsPath())).status).toBe(403);
    expect((await call(stack, null, "GET", objectsPath())).status).toBe(401);
    expect((await call(stack, "not-a-token", "GET", objectsPath())).status).toBe(401);
  });

  it("refuses changes by commenters and viewers", async () => {
    const { body } = await call(stack, session.tokens.owner, "POST", objectsPath(), sticky("keep"));
    for (const role of ["commenter", "viewer"] as const) {
      const token = session.tokens[role];
      const path = `${objectsPath()}/${body.id}`;
      expect((await call(stack, token, "POST", objectsPath(), sticky())).status).toBe(403);
      expect((await call(stack, token, "PATCH", path, { text: "changed" })).status).toBe(403);
      expect((await call(stack, token, "DELETE", path)).status).toBe(403);
    }
    const list = await call(stack, session.tokens.owner, "GET", objectsPath());
    expect(list.body.objects.find((o: any) => o.id === body.id).text).toBe("keep");
  });

  it.each([
    ["an unknown type", { ...sticky(), type: "circle" }],
    ["a missing type", { x: 1, y: 1 }],
    ["text as a coordinate", { ...sticky(), x: "100" }],
    ["a negative size", { ...sticky(), w: -5 }],
    ["text that is too long", { ...sticky(), text: "x".repeat(10_001) }],
    ["CSS in a color", { ...sticky(), style: { fill: "url(https://example.com)" } }],
    ["an array", []],
    ["broken JSON", "{"],
  ])("answers 400 with a JSON error for %s", async (_name, payload) => {
    const { status, body } = await call(
      stack,
      session.tokens.owner,
      "POST",
      objectsPath(),
      payload,
    );
    expect(status).toBe(400);
    expect(body.error).toMatchObject({ code: expect.any(String), message: expect.any(String) });
  });

  it("validates updates against the stored object", async () => {
    const { body } = await call(stack, session.tokens.owner, "POST", objectsPath(), sticky());
    const path = `${objectsPath()}/${body.id}`;
    const patch = (value: unknown) => call(stack, session.tokens.owner, "PATCH", path, value);
    expect((await patch({})).status).toBe(400);
    expect((await patch({ w: 0 })).status).toBe(400);
    expect((await patch({ type: "rect" })).status).toBe(400);
    expect((await patch({ type: "sticky", x: 5 })).status).toBe(200);
  });

  it("answers 404 for boards and objects that don't exist", async () => {
    const missing = "/api/boards/00000000-0000-4000-8000-000000000000/objects";
    expect((await call(stack, session.tokens.owner, "GET", missing)).status).toBe(404);
    expect(
      (await call(stack, session.tokens.owner, "GET", "/api/boards/nope/objects")).status,
    ).toBe(404);
    const patch = await call(stack, session.tokens.owner, "PATCH", `${objectsPath()}/nope`, {
      x: 1,
    });
    expect(patch.status).toBe(404);
  });

  it("creates one object for a repeated Idempotency-Key, even at the same moment", async () => {
    const { boardId, tokens } = await newSession(stack);
    const path = `/api/boards/${boardId}/objects`;
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        call(stack, tokens.owner, "POST", path, sticky(), { "idempotency-key": "retry-1" }),
      ),
    );
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect((await call(stack, tokens.owner, "GET", path)).body.objects).toHaveLength(1);
  });

  it("forbids proxies to keep any reply", async () => {
    const { boardId, tokens } = await newSession(stack);
    const board = `${stack.api}/api/boards/${boardId}/objects`;
    for (const headers of [{ authorization: `Bearer ${tokens.owner}` }, undefined]) {
      const response = await fetch(board, headers ? { headers } : {});
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("doesn't offer the session endpoint when the flag is off", async () => {
    const other = await startStack({ ENABLE_EVAL_API: "false" });
    expect((await call(other, null, "POST", "/api/eval/session")).status).toBe(404);
    await other.close();
  });
});
