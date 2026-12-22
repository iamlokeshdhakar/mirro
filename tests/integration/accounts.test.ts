import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, connect, newSession, startStack, sticky, until, type Stack } from "./harness.ts";

let stack: Stack;
beforeAll(async () => {
  stack = await startStack();
});
afterAll(() => stack.close());

interface Person {
  id: string;
  email: string;
  /** The value of the session cookie, which is an ordinary API token. */
  token: string;
  workspaceId: string;
}

async function register(name: string): Promise<Person> {
  const email = `${name}-${randomUUID()}@example.com`.toLowerCase();
  const response = await fetch(`${stack.api}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, email, password: "correct horse battery" }),
  });
  expect(response.status).toBe(201);
  const cookie = response.headers.get("set-cookie")!;
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Lax/);
  const token = cookie.match(/mirro_session=([^;]+)/)![1]!;
  const { user } = (await response.json()) as { user: { id: string } };
  const { body } = await call(stack, token, "GET", "/api/workspaces");
  return { id: user.id, email, token, workspaceId: body.workspaces[0].id };
}
async function newBoard(owner: Person, title = "Plan"): Promise<string> {
  const { status, body } = await call(stack, owner.token, "POST", "/api/boards", {
    workspaceId: owner.workspaceId,
    title,
  });
  expect(status).toBe(201);
  return body.board.id;
}

describe("accounts", () => {
  it("registers, signs in and refuses a wrong password", async () => {
    const ana = await register("Ana");
    const login = (password: string) =>
      call(stack, null, "POST", "/api/auth/login", { email: ana.email.toUpperCase(), password });
    expect((await login("correct horse battery")).status).toBe(200);
    expect((await login("nope")).status).toBe(401);
    const again = { name: "x", email: ana.email, password: "long enough" };
    expect((await call(stack, null, "POST", "/api/auth/register", again)).status).toBe(409);
  });

  it("gives a guest a board with content", async () => {
    const response = await fetch(`${stack.api}/api/auth/guest`, { method: "POST" });
    const { boardId } = (await response.json()) as { boardId: string };
    const token = response.headers.get("set-cookie")!.match(/mirro_session=([^;]+)/)![1]!;
    const { body } = await call(stack, token, "GET", `/api/boards/${boardId}/objects`);
    expect(body.objects.length).toBeGreaterThan(10);
    const boards = await call(stack, token, "GET", "/api/boards");
    expect(boards.body.boards).toMatchObject([
      { id: boardId, title: "Welcome to Mirro", role: "owner" },
    ]);
    const note = { type: "sticky", x: 0, y: 0, text: "Mine" };
    const added = await call(stack, token, "POST", `/api/boards/${boardId}/objects`, note);
    expect(added.status).toBe(201);
  });

  it("opens a browser session with a role token, and only with a valid one", async () => {
    const { tokens } = await newSession(stack);
    const open = (token: string) => call(stack, null, "POST", "/api/auth/session", { token });
    expect(await open(tokens.viewer)).toMatchObject({
      status: 200,
      body: { user: { name: "Eval Viewer" } },
    });
    expect((await open("rubbish")).status).toBe(401);
  });

  it("refuses a cookie request that comes from another website", async () => {
    const ana = await register("Ana");
    const send = (origin: string) =>
      call(
        stack,
        null,
        "POST",
        "/api/workspaces",
        { name: "x" },
        { cookie: `mirro_session=${ana.token}`, origin },
      );
    expect((await send("https://evil.example")).status).toBe(403);
    expect((await send("http://localhost:3000")).status).toBe(201);
  });
});

describe("workspaces and boards", () => {
  it("keeps strangers out of everything", async () => {
    const [ana, eve] = [await register("Ana"), await register("Eve")];
    const board = await newBoard(ana);
    for (const [method, path, body] of [
      ["GET", `/api/boards/${board}`],
      ["GET", `/api/boards/${board}/members`],
      ["GET", `/api/boards/${board}/comments`],
      ["GET", `/api/boards/${board}/activity`],
      ["GET", `/api/boards/${board}/ai-jobs`],
      ["POST", `/api/boards/${board}/realtime-token`],
      ["POST", `/api/boards/${board}/ai-jobs`, { type: "summary" }],
      ["POST", `/api/boards/${board}/invites`, { role: "editor" }],
      ["PATCH", `/api/boards/${board}`, { title: "mine" }],
      ["DELETE", `/api/boards/${board}`],
    ] as const) {
      expect((await call(stack, eve.token, method, path, body)).status, `${method} ${path}`).toBe(
        403,
      );
    }
    const workspace = `/api/workspaces/${ana.workspaceId}/members`;
    expect((await call(stack, eve.token, "GET", workspace)).status).toBe(404);
    expect(
      (await call(stack, eve.token, "POST", "/api/boards", { workspaceId: ana.workspaceId }))
        .status,
    ).toBe(404);
    expect((await call(stack, eve.token, "GET", "/api/boards")).body.boards).toEqual([]);
  });

  it("inherits the workspace role, and lets a board override it", async () => {
    const [ana, ben] = [await register("Ana"), await register("Ben")];
    const board = await newBoard(ana);
    const objects = `/api/boards/${board}/objects`;
    await call(stack, ana.token, "POST", `/api/workspaces/${ana.workspaceId}/members`, {
      email: ben.email,
      role: "editor",
    });
    expect((await call(stack, ben.token, "POST", objects, sticky())).status).toBe(201);
    await call(stack, ana.token, "PATCH", `/api/boards/${board}/members/${ben.id}`, {
      role: "viewer",
    });
    expect((await call(stack, ben.token, "POST", objects, sticky())).status).toBe(403);
    expect((await call(stack, ben.token, "GET", objects)).status).toBe(200);
  });

  it("never leaves a board or workspace without an owner", async () => {
    const ana = await register("Ana");
    const board = await newBoard(ana);
    const demote = (path: string) => call(stack, ana.token, "PATCH", path, { role: "viewer" });
    expect((await demote(`/api/boards/${board}/members/${ana.id}`)).status).toBe(409);
    expect((await demote(`/api/workspaces/${ana.workspaceId}/members/${ana.id}`)).status).toBe(409);
  });

  it("lets people in by link, without lowering a role, until the link is turned off", async () => {
    const [ana, ben, cem] = [await register("Ana"), await register("Ben"), await register("Cem")];
    const board = await newBoard(ana);
    const { body } = await call(stack, ana.token, "POST", `/api/boards/${board}/invites`, {
      role: "viewer",
    });
    const accept = (p: Person) =>
      call(stack, p.token, "POST", "/api/invites/accept", { token: body.invite.token });
    expect(await accept(ben)).toEqual({ status: 200, body: { boardId: board } });
    await accept(ana);
    const roles = (await call(stack, ben.token, "GET", `/api/boards/${board}/members`)).body
      .members;
    expect(roles.find((m: any) => m.userId === ana.id).role).toBe("owner");
    expect(roles.find((m: any) => m.userId === ben.id).role).toBe("viewer");
    await call(stack, ana.token, "DELETE", `/api/boards/${board}/invites`);
    expect((await accept(cem)).status).toBe(404);
  });

  it("carries a new title to open browsers, and a title typed there to the dashboard", async () => {
    const ana = await register("Ana");
    const board = await newBoard(ana, "First");
    const browser = await connect(stack, board, ana.token);
    await call(stack, ana.token, "PATCH", `/api/boards/${board}`, { title: "Second" });
    const meta = browser.doc.getMap("meta");
    await until(() => meta.get("title") === "Second");
    browser.close();
    const later = await connect(stack, board, ana.token);
    later.doc.getMap("meta").set("title", "Third");
    await until(() => !later.provider.hasUnsyncedChanges);
    later.close();
    await stack.stopRealtime(); // saving the title may wait a few seconds, but not past a restart
    await stack.startRealtime();
    const { body } = await call(stack, ana.token, "GET", "/api/boards?search=thi");
    expect(body.boards).toMatchObject([{ id: board, title: "Third", role: "owner" }]);
  });

  it("makes an archived board read-only, and closes a deleted one", async () => {
    const ana = await register("Ana");
    const board = await newBoard(ana);
    const browser = await connect(stack, board, ana.token);
    const notices: string[] = [];
    browser.provider.on("stateless", ({ payload }: { payload: string }) => notices.push(payload));
    await call(stack, ana.token, "PATCH", `/api/boards/${board}`, { archived: true });
    await until(() => notices.some((n) => n.includes('"archived":true')));
    expect(
      (await call(stack, ana.token, "POST", `/api/boards/${board}/objects`, sticky())).status,
    ).toBe(409);
    await call(stack, ana.token, "DELETE", `/api/boards/${board}`);
    await until(() => notices.some((n) => n.includes("access-revoked")));
    expect((await call(stack, ana.token, "GET", `/api/boards/${board}`)).status).toBe(404);
    browser.close();
  });
});
