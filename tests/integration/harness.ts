import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { apiEnv, createLogger, loadEnv, realtimeEnv } from "@mirro/config";
import { readObjects } from "@mirro/crdt";
import { createDatabase, type Database } from "@mirro/database";
import type { BoardObject, Role } from "@mirro/schemas";
import * as Y from "yjs";
import { createApiServer } from "../../apps/api/src/server.ts";
import { createRealtimeServer } from "../../apps/realtime/src/server.ts";

export const DATABASE_URL =
  process.env["TEST_DATABASE_URL"] ?? "postgresql://mirro:mirro@localhost:5432/mirro_test";
export const REDIS_URL = process.env["TEST_REDIS_URL"] ?? "redis://localhost:6379";
const LOG_LEVEL = process.env["TEST_LOG_LEVEL"] ?? "silent";

export const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

export interface Stack {
  api: string;
  realtimeUrl: string;
  db: Database;
  realtime: ReturnType<typeof createRealtimeServer>;
  stopRealtime(): Promise<void>;
  startRealtime(): Promise<void>;
  /** Kills the realtime process with SIGKILL. Needs `realtimeProcess: true`. */
  killRealtime(): Promise<void>;
  close(): Promise<void>;
}

/** The real API and realtime service on free ports, with a real PostgreSQL and Redis. */
export async function startStack(
  overrides: Record<string, string> = {},
  { realtimeProcess = false } = {},
): Promise<Stack> {
  const [apiPort, realtimePort] = [await freePort(), await freePort()];
  const source = {
    NODE_ENV: "test",
    DATABASE_URL,
    REDIS_URL,
    AUTH_SECRET: "a".repeat(40),
    INTERNAL_API_SECRET: "b".repeat(40),
    REALTIME_INTERNAL_URL: `http://127.0.0.1:${realtimePort}`,
    PUBLIC_REALTIME_URL: `ws://127.0.0.1:${realtimePort}/collab`,
    ENABLE_EVAL_API: "true",
    ...overrides,
  };
  const log = createLogger("test", LOG_LEVEL);
  const db = createDatabase(DATABASE_URL, 10);
  const newRealtime = () => createRealtimeServer(loadEnv(realtimeEnv, source), db, log);
  const api = await createApiServer(loadEnv(apiEnv, source), db, log);
  await api.listen({ port: apiPort, host: "127.0.0.1" });

  // Normally the realtime service runs inside the test, so a test can look into it. To test
  // a crash it runs as a separate process, which can be killed without any chance to clean up.
  let realtime = newRealtime();
  let child: ChildProcess | null = null;
  const start = async () => {
    if (!realtimeProcess) {
      realtime = newRealtime();
      return void (await realtime.listen(realtimePort));
    }
    const env = { ...process.env, ...source, PORT: String(realtimePort), LOG_LEVEL };
    child = spawn(process.execPath, ["apps/realtime/src/main.ts"], { env, stdio: "inherit" });
    await until(
      async () =>
        (await fetch(`http://127.0.0.1:${realtimePort}/health`).catch(() => null))?.ok ?? false,
    );
  };
  const stop = async (signal: NodeJS.Signals) => {
    if (!realtimeProcess) return realtime.close();
    const exited = once(child!, "exit");
    child!.kill(signal);
    await exited;
  };
  await start();

  return {
    api: `http://127.0.0.1:${apiPort}`,
    realtimeUrl: source.PUBLIC_REALTIME_URL,
    db,
    get realtime() {
      return realtime;
    },
    stopRealtime: () => stop("SIGTERM"),
    startRealtime: start,
    killRealtime: () => stop("SIGKILL"),
    async close() {
      await api.close();
      await stop("SIGTERM");
      await db.$disconnect();
    },
  };
}

export interface Session {
  boardId: string;
  tokens: Record<Role, string>;
}

export async function newSession(stack: Stack): Promise<Session> {
  const response = await fetch(`${stack.api}/api/eval/session`, { method: "POST" });
  const body = (await response.json()) as Record<string, string>;
  if (!response.ok) throw new Error(`No session: ${JSON.stringify(body)}`);
  return {
    boardId: body["board_id"]!,
    tokens: {
      owner: body["owner_token"]!,
      editor: body["editor_token"]!,
      commenter: body["commenter_token"]!,
      viewer: body["viewer_token"]!,
    },
  };
}

export async function call(
  stack: Stack,
  token: string | null,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: any }> {
  const response = await fetch(stack.api + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

export const sticky = (text = "note", x = 0, y = 0) => ({
  type: "sticky",
  x,
  y,
  w: 200,
  h: 150,
  text,
});

/** What a browser runs: a Yjs document, synced by the same provider the web app uses. */
export interface Client {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  objects(): BoardObject[];
  goOffline(): void;
  goOnline(): Promise<void>;
  close(): void;
}

export async function connect(stack: Stack, boardId: string, token: string, doc = new Y.Doc()) {
  const socket = new HocuspocusProviderWebsocket({
    url: stack.realtimeUrl,
    delay: 50,
    minDelay: 50,
    maxDelay: 200,
  });
  const provider = new HocuspocusProvider({
    websocketProvider: socket,
    name: boardId,
    document: doc,
    token,
  });
  provider.attach();
  const client: Client = {
    doc,
    provider,
    objects: () => readObjects(doc),
    goOffline: () => socket.disconnect(),
    async goOnline() {
      await until(() => socket.status === "disconnected");
      await socket.connect();
      await until(() => provider.isSynced && !provider.hasUnsyncedChanges);
    },
    close() {
      provider.destroy();
      socket.destroy();
    },
  };
  await new Promise<void>((resolve, reject) => {
    provider.on("synced", () => resolve());
    provider.on("authenticationFailed", ({ reason }: { reason: string }) =>
      reject(new Error(reason)),
    );
  });
  return client;
}

export async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 8_000) {
  const end = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${condition}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}
