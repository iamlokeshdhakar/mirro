import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { createObject } from "@mirro/crdt";
import { createDatabase, type Database } from "@mirro/database";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  call,
  connect,
  DATABASE_URL,
  freePort,
  newSession,
  REDIS_URL,
  sticky,
  until,
  type Stack,
} from "./harness.ts";

// The way the free deployment runs: packed into one file, all services in one process, one port,
// starting with an empty database.
const NAME = "mirro_combined_test";
const url = new URL(DATABASE_URL);
url.pathname = `/${NAME}`;

let admin: Database;
let port: number;
let service: ChildProcess;
let output = "";
let stack: Stack;

async function start() {
  output = "";
  service = spawn(process.execPath, ["apps/combined/dist/main.js"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      LOG_LEVEL: "info",
      PORT: String(port),
      DATABASE_URL: url.href,
      REDIS_URL,
      AUTH_SECRET: "a".repeat(40),
      INTERNAL_API_SECRET: "b".repeat(40),
      PUBLIC_REALTIME_URL: `ws://127.0.0.1:${port}/collab`,
      ENABLE_EVAL_API: "true",
      AI_PROVIDER: "none",
    },
  });
  service.stdout!.on("data", (data) => (output += data));
  service.stderr!.on("data", (data) => (output += data));
  await until(async () => {
    if (service.exitCode !== null) throw new Error(`It stopped: ${output.slice(0, 1_000)}`);
    return (await fetch(`${stack.api}/health`).catch(() => null))?.ok ?? false;
  }, 15_000);
}
async function stop() {
  if (service.exitCode !== null) return;
  const exited = once(service, "exit");
  service.kill("SIGTERM");
  await exited;
}

beforeAll(async () => {
  await promisify(execFile)(process.execPath, ["build.ts"], { cwd: "apps/combined" });
  admin = createDatabase(DATABASE_URL, 1);
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
  await admin.$executeRawUnsafe(`CREATE DATABASE ${NAME}`);
  port = await freePort();
  // The helpers only need the two addresses.
  stack = {
    api: `http://127.0.0.1:${port}`,
    realtimeUrl: `ws://127.0.0.1:${port}/collab`,
  } as Stack;
  await start();
}, 40_000);
afterAll(async () => {
  await stop();
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
  await admin.$disconnect();
});

it("serves the API and live connections at one port, and keeps the board over a restart", async () => {
  expect(output).toContain("updated the database"); // it was empty
  const { boardId, tokens } = await newSession(stack);
  const path = `/api/boards/${boardId}/objects`;
  const person = await connect(stack, boardId, tokens.editor);
  await call(stack, tokens.owner, "POST", path, sticky("from API"));
  await until(() => person.objects().length === 1);

  // An edit right before the service is told to stop.
  createObject(person.doc, { ...sticky("from browser"), type: "sticky" }, { id: "me", name: "Me" });
  await until(() => !person.provider.hasUnsyncedChanges);
  await stop();
  await start();
  expect(output).not.toContain("updated the database"); // nothing to do this time

  const { body } = await call(stack, tokens.viewer, "GET", path);
  expect(body.objects.map((o: { text: string }) => o.text).sort()).toEqual([
    "from API",
    "from browser",
  ]);
  // The browser finds its way back by itself.
  await call(stack, tokens.owner, "POST", path, sticky("after the restart"));
  await until(() => person.objects().length === 3);
  person.close();
}, 40_000);

it("doesn't let anyone outside reach the services' internal API", async () => {
  const { boardId } = await newSession(stack);
  const response = await fetch(`${stack.api}/internal/boards/${boardId}/objects`, {
    headers: { "x-internal-secret": "b".repeat(40) },
  });
  expect(response.status).toBe(404);
});
