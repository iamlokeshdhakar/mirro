// Load test:  pnpm test:load [address] [--boards 5] [--people 8] [--seconds 20]
//
// Written for Node and not for k6, because most of the traffic is Yjs over WebSocket. k6 can open
// sockets but can't take part in the sync, so it couldn't tell whether an edit arrived.
import { execFileSync } from "node:child_process";
import { cpus } from "node:os";
import { parseArgs } from "node:util";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { createObject, readObjects, updateObject } from "@mirro/crdt";
import WebSocket from "ws";
import * as Y from "yjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    boards: { type: "string", default: "5" },
    people: { type: "string", default: "8" },
    seconds: { type: "string", default: "20" },
  },
});
const site = (positionals[0] ?? "http://localhost:3000").replace(/\/$/, "");
const [BOARDS, PEOPLE, SECONDS] = [values.boards, values.people, values.seconds].map(Number) as [
  number,
  number,
  number,
];
const isLocal = /localhost|127\.0\.0\.1/.test(site);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Collects timings of one kind of request. */
class Timings {
  readonly ms: number[] = [];
  errors = 0;
  row(name: string, seconds?: number) {
    const sorted = this.ms.toSorted((a, b) => a - b);
    const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
    const total = this.ms.length + this.errors;
    return {
      what: name,
      count: total,
      "per second": seconds ? Math.round(total / seconds) : "",
      "p50 ms": Math.round(at(0.5) ?? 0),
      "p95 ms": Math.round(at(0.95) ?? 0),
      "max ms": Math.round(sorted.at(-1) ?? 0),
      errors: `${this.errors} (${((100 * this.errors) / Math.max(1, total)).toFixed(1)}%)`,
    };
  }
}

async function request(timings: Timings, method: string, path: string, token = "", body?: unknown) {
  const start = performance.now();
  try {
    const response = await fetch(site + path, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    const json: any = await response.json();
    if (!response.ok) throw new Error(`${response.status}`);
    timings.ms.push(performance.now() - start);
    return json;
  } catch {
    timings.errors++;
    return null;
  }
}

const setup = new Timings();
let unexpectedCloses = 0;
let connectionsOpened = 0;

async function openBoard() {
  const s = await request(setup, "POST", "/api/eval/session");
  if (!s) throw new Error("could not create a session");
  return {
    id: s.board_id as string,
    owner: s.owner_token as string,
    editor: s.editor_token as string,
  };
}
type Board = Awaited<ReturnType<typeof openBoard>>;

async function join(board: Board, timings: Timings) {
  const live = await request(setup, "POST", `/api/boards/${board.id}/realtime-token`, board.editor);
  const start = performance.now();
  class FromSite extends WebSocket {
    constructor(url: string) {
      super(url, { origin: site });
    }
  }
  const socket = new HocuspocusProviderWebsocket({ url: live.url, WebSocketPolyfill: FromSite });
  const doc = new Y.Doc();
  const provider = new HocuspocusProvider({
    websocketProvider: socket,
    name: board.id,
    document: doc,
    token: live.token,
  });
  let leaving = false;
  provider.on("disconnect", () => void (leaving || unexpectedCloses++));
  provider.attach();
  await new Promise<void>((resolve) => provider.on("synced", () => resolve()));
  connectionsOpened++;
  timings.ms.push(performance.now() - start);
  return {
    doc,
    provider,
    leave() {
      leaving = true;
      provider.destroy();
      socket.destroy();
    },
  };
}
type Person = Awaited<ReturnType<typeof join>>;

/** Memory of each service on this machine. Remote ones have to be read from the host's dashboard. */
function memory() {
  if (!isLocal) return {};
  const lines = execFileSync("ps", ["-eo", "rss,args"], { encoding: "utf8" }).split("\n");
  const of = (part: string) => {
    const line = lines.find((l) => /^\s*\d+ (\S*\/)?node /.test(l) && l.includes(part));
    return line ? `${Math.round(Number.parseInt(line) / 1024)} MB` : "-";
  };
  return {
    api: of("apps/api/src/main.ts"),
    realtime: of("apps/realtime/src/main.ts"),
    worker: of("apps/worker/src/main.ts"),
  };
}

const note = (i: number) => ({
  type: "sticky" as const,
  x: (i % 40) * 220,
  y: Math.floor(i / 40) * 220,
  text: `Note ${i}`,
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const failures: string[] = [];
const expectTrue = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok    " : "FAILED"}  ${what}`);
  if (!ok) failures.push(what);
};

console.log(`${site}, ${new Date().toISOString()}`);
if (isLocal) {
  console.log(
    `Everything on one machine, load generator included: ${cpus().length} × ${cpus()[0]!.model}`,
  );
}
const memoryBefore = memory();

// 1. 100 creations in the same moment by two people, five times over.
const burst = new Timings();
const board = await openBoard();
let burstSeconds = 0;
for (let round = 0; round < 5; round++) {
  const start = performance.now();
  await Promise.all(
    Array.from({ length: 100 }, (_, i) =>
      request(
        burst,
        "POST",
        `/api/boards/${board.id}/objects`,
        i % 2 ? board.owner : board.editor,
        note(i),
      ),
    ),
  );
  burstSeconds += (performance.now() - start) / 1000;
}
const stored = await request(setup, "GET", `/api/boards/${board.id}/objects`, board.owner);
expectTrue(
  stored.objects.length === burst.ms.length,
  `all ${burst.ms.length} confirmed objects are stored`,
);

// 2. A workshop: every board has several people who all edit over WebSocket, while a script
//    creates and changes objects over REST.
const [joins, creates, patches, seen] = [
  new Timings(),
  new Timings(),
  new Timings(),
  new Timings(),
];
const boards = await Promise.all(Array.from({ length: BOARDS }, openBoard));
const rooms = await Promise.all(
  boards.map(async (b) => ({
    board: b,
    people: await Promise.all(Array.from({ length: PEOPLE }, () => join(b, joins))),
  })),
);

/** Measures how long an edit takes until another person has it. */
function watch(person: Person, sent: Map<string, number>) {
  person.doc.getMap("objects").observeDeep((events) => {
    for (const event of events) {
      const id = event.path[0] ?? [...event.changes.keys.keys()][0];
      const start = sent.get(String(id));
      if (start === undefined) continue;
      seen.ms.push(performance.now() - start);
      sent.delete(String(id));
    }
  });
}

const actor = { id: "load", name: "Load test" };
const until = performance.now() + SECONDS * 1000;
let liveEdits = 0;
await Promise.all(
  rooms.flatMap(({ board: b, people }) => {
    const sent = new Map<string, number>();
    watch(people[1] ?? people[0]!, sent);
    const path = `/api/boards/${b.id}/objects`;
    return [
      // People who drag things around: about 10 changes a second each.
      ...people.map(async (person, n) => {
        await sleep(Math.random() * 100);
        const id = createObject(person.doc, note(n), actor);
        while (performance.now() < until) {
          if (n === 0 && !sent.has(id)) sent.set(id, performance.now());
          updateObject(person.doc, id, { x: Math.random() * 5000, y: Math.random() * 5000 });
          liveEdits++;
          await sleep(100);
        }
      }),
      // Two REST clients for each board, one request after the other.
      ...[b.owner, b.editor].map(async (token, n) => {
        for (let i = 0; performance.now() < until; i++) {
          const made = await request(creates, "POST", path, token, note(100 + i));
          if (made)
            await request(patches, "PATCH", `${path}/${made.id}`, token, { x: i, text: `${n}` });
          await sleep(50);
        }
      }),
    ];
  }),
);
const memoryDuring = memory();

// Everybody has to end up with the same board, and so does the server.
await sleep(1500);
let converged = 0;
for (const { board: b, people } of rooms) {
  const { objects } = await request(setup, "GET", `/api/boards/${b.id}/objects`, b.owner);
  const byId = (list: { id: string }[]) =>
    list.toSorted((x, y) => (x.id < y.id ? -1 : 1)).map((o: any) => [o.id, o.x, o.y, o.text]);
  if (people.every((p) => same(byId(readObjects(p.doc)), byId(objects)))) converged++;
}
expectTrue(
  converged === BOARDS,
  `everyone has the same board as the server, on ${converged} of ${BOARDS} boards`,
);
rooms.forEach(({ people }) => people.forEach((p) => p.leave()));

// 3. A big board: 1,000 objects, then new people open it.
const big = await openBoard();
const [author, bigJoins, bigGets, bigCreates] = [
  await join(big, new Timings()),
  new Timings(),
  new Timings(),
  new Timings(),
];
author.doc.transact(() => {
  for (let i = 0; i < 1000; i++) createObject(author.doc, note(i), actor);
});
while (author.provider.hasUnsyncedChanges) await sleep(20);
for (let i = 0; i < 10; i++) {
  const person = await join(big, bigJoins);
  if (readObjects(person.doc).length < 1000)
    failures.push("a joining person got part of the board");
  person.leave();
  await request(bigGets, "GET", `/api/boards/${big.id}/objects`, big.owner);
  await request(bigCreates, "POST", `/api/boards/${big.id}/objects`, big.owner, note(2000 + i));
}
author.leave();

console.table([
  burst.row("100 creations at once, 5 times", burstSeconds),
  joins.row(`join a board, ${BOARDS * PEOPLE} people at once`),
  creates.row("REST create during the workshop", SECONDS),
  patches.row("REST change during the workshop", SECONDS),
  seen.row("live edit until another person has it"),
  bigJoins.row("join a board with 1,000 objects"),
  bigGets.row("GET all of 1,000 objects"),
  bigCreates.row("REST create on that board"),
]);
console.log(
  `Workshop: ${BOARDS} boards × ${PEOPLE} people for ${SECONDS} s, ${Math.round(liveEdits / SECONDS)} live edits a second`,
);
console.log(`WebSocket connections: ${connectionsOpened} opened, ${unexpectedCloses} lost`);
if (isLocal) console.table({ before: memoryBefore, "under load": memoryDuring, after: memory() });
expectTrue(
  setup.errors + burst.errors + creates.errors + patches.errors === 0,
  "no request failed",
);
expectTrue(unexpectedCloses === 0, "no connection was lost");
process.exit(failures.length ? 1 : 0);
