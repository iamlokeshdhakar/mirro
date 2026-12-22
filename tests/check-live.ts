// Checks a deployment from the outside, the way the evaluator would:
//   pnpm check:live https://your-app.vercel.app
// It opens its own evaluation board, so nobody's data is touched. Works locally as well.
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { readObjects } from "@mirro/crdt";
import WebSocket from "ws";
import * as Y from "yjs";

const site = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const CREATIONS = 100;

function fail(reason: string): never {
  console.error(`FAILED  ${reason}`);
  process.exit(1);
}
function check(ok: boolean, what: string) {
  if (!ok) fail(what);
  console.log(`ok      ${what}`);
}

async function call(method: string, path: string, token?: string, body?: unknown) {
  const response = await fetch(site + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20_000),
  }).catch((error: unknown) => fail(`${method} ${path} got no answer: ${String(error)}`));
  const text = await response.text();
  try {
    return { status: response.status, headers: response.headers, body: JSON.parse(text) };
  } catch {
    return fail(`${method} ${path} answered ${response.status} with something that isn't JSON`);
  }
}

async function join(url: string, board: string, token: string) {
  const { body } = await call("POST", `/api/boards/${board}/realtime-token`, token);
  // Send the website's address like a browser does, so a wrong ALLOWED_ORIGINS shows up here.
  class FromSite extends WebSocket {
    constructor(address: string) {
      super(address, { origin: site });
    }
  }
  const socket = new HocuspocusProviderWebsocket({ url, WebSocketPolyfill: FromSite });
  const document = new Y.Doc();
  const provider = new HocuspocusProvider({
    websocketProvider: socket,
    name: board,
    document,
    token: body.token,
  });
  provider.attach();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(
      () => fail(`no live connection to ${url}. Check ALLOWED_ORIGINS and the realtime domain.`),
      15_000,
    );
    provider.on("synced", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  return {
    objects: () => readObjects(document),
    close: () => {
      provider.destroy();
      socket.destroy();
    },
  };
}

console.log(`Checking ${site}\n`);
check((await fetch(site)).status === 200, "the website opens");

// A server on a free plan sleeps when nobody uses it, and the first request wakes it.
const asked = Date.now();
while (Date.now() - asked < 180_000) {
  const response = await fetch(`${site}/api/health`, { signal: AbortSignal.timeout(130_000) });
  if (response.headers.get("content-type")?.includes("json")) break;
  await response.body?.cancel();
  await new Promise((resolve) => setTimeout(resolve, 3_000));
}
const waited = Date.now() - asked;
console.log(
  waited > 5_000 ? `        (the server took ${Math.round(waited / 1000)} s to wake up)` : "",
);

const health = await call("GET", "/api/health");
check(health.status === 200 && health.body.database === true, "the API reaches the database");
check(health.body.redis === true, "the API reaches Redis");
check(health.headers.get("cache-control") === "no-store", "API replies aren't cached");

const session = await call("POST", "/api/eval/session");
check(session.status === 201, "POST /api/eval/session gives a board and tokens");
const { board_id: board, owner_token, editor_token, commenter_token, viewer_token } = session.body;

const live = await call("POST", `/api/boards/${board}/realtime-token`, owner_token);
const liveUrl: string = live.body.url;
if (site.startsWith("https:")) {
  check(liveUrl.startsWith("wss:"), "the live connection is encrypted");
}
const people = [await join(liveUrl, board, owner_token), await join(liveUrl, board, viewer_token)];
check(true, "two people are connected live");

const note = (i: number) => ({ type: "sticky", x: i * 10, y: 0, text: `Note ${i}` });
const objects = `/api/boards/${board}/objects`;
const started = Date.now();
const created = await Promise.all(
  Array.from({ length: CREATIONS }, (_, i) =>
    call("POST", objects, i % 2 ? editor_token : owner_token, note(i)),
  ),
);
const took = Date.now() - started;
const failed = created.filter((r) => r.status !== 201);
check(
  failed.length === 0,
  failed.length
    ? `${failed.length} of ${CREATIONS} creations failed, first with ${failed[0]!.status}`
    : `${CREATIONS} objects created at the same moment by two people (${took} ms)`,
);
const ids = created.map((r) => r.body.id as string);
const stored = new Set(
  (await call("GET", objects, owner_token)).body.objects.map((o: any) => o.id),
);
check(
  ids.every((id) => stored.has(id)),
  "every one of them is stored",
);

const end = Date.now() + 10_000;
while (!people.every((p) => p.objects().length === CREATIONS) && Date.now() < end) {
  await new Promise((resolve) => setTimeout(resolve, 50));
}
check(
  people.every((p) => p.objects().length === CREATIONS),
  "every one of them reached both people live",
);

for (const [role, token] of Object.entries({ commenter: commenter_token, viewer: viewer_token })) {
  const { status } = await call("POST", objects, token, note(0));
  check(status === 403, `a ${role} can't add objects`);
}
people.forEach((p) => p.close());
console.log("\nEverything works.");
process.exit(0);
