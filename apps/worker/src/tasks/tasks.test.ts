import { intersects } from "@mirro/crdt";
import type { BoardObject, DiagramResult, SummaryResult } from "@mirro/schemas";
import { clusterResultSchema, diagramResultSchema, summaryResultSchema } from "@mirro/schemas";
import { describe, expect, it } from "vitest";
import { JobError } from "../model/errors.ts";
import { wireSchema } from "../model/schema.ts";
import { clusterTask } from "./cluster.ts";
import { diagramTask } from "./diagram.ts";
import { arrange, overlaps } from "./layout.ts";
import { summaryTask } from "./summary.ts";
import { BadAnswer } from "./task.ts";

const object = (id: string, text: string, type: BoardObject["type"] = "sticky"): BoardObject => ({
  id,
  type,
  text,
  x: 0,
  y: 0,
  w: 200,
  h: 200,
  z: 0,
  style: {},
  metadata: { authorName: "Priya" },
  createdAt: "",
  updatedAt: "",
  createdBy: "user",
});

const board = [
  object("a", "Releases take two days"),
  object("b", "CI is slow"),
  object("c", "Lunch was great"),
  object("d", "  "),
  object("e", "Backlog", "frame"),
];

describe("grouping notes", () => {
  const cluster = (objectIds: string[]) => ({
    title: "Slow releases",
    summary: "Shipping takes long.",
    objectIds,
    suggestedColor: "#FDE68A",
  });

  it("sends only notes with text, under short names", () => {
    expect(clusterTask(board, []).content).toEqual({
      notes: [
        { id: "n1", text: "Releases take two days" },
        { id: "n2", text: "CI is slow" },
        { id: "n3", text: "Lunch was great" },
      ],
    });
  });

  it("turns the names back and reports every note that is left over", () => {
    // The answer forgets to mention n3 at all.
    const result = clusterTask(board, []).finish({
      clusters: [cluster(["n1", "n2"])],
      unassignedObjectIds: [],
    });
    expect(result.clusters[0]!.objectIds).toEqual(["a", "b"]);
    expect(result.unassignedObjectIds).toEqual(["c"]);
  });

  it("refuses a note that doesn't exist, even one with a real id of the board", () => {
    const { finish } = clusterTask(board, []);
    for (const id of ["n9", "a", "d"]) {
      const answer = { clusters: [cluster(["n1", id])], unassignedObjectIds: [] };
      expect(() => finish(answer)).toThrow(BadAnswer);
    }
  });

  it("refuses a note in two groups", () => {
    const answer = {
      clusters: [cluster(["n1", "n2"]), cluster(["n2", "n3"])],
      unassignedObjectIds: [],
    };
    expect(() => clusterTask(board, []).finish(answer)).toThrow(BadAnswer);
  });

  it("looks only at the selection, and needs two notes", () => {
    expect(clusterTask(board, ["a", "c"]).content).toMatchObject({ notes: { length: 2 } });
    expect(() => clusterTask(board, ["a"])).toThrow(JobError);
  });

  it("says so when there is too much text, instead of leaving notes out", () => {
    const long = Array.from({ length: 10 }, (_, i) => object(`o${i}`, "x".repeat(9_000)));
    expect(() => clusterTask(long, [])).toThrow(/Select fewer notes/);
  });
});

describe("diagrams", () => {
  const node = (id: string, x = 0, y = 0): DiagramResult["nodes"][number] => ({
    id,
    type: "rect",
    label: id,
    x,
    y,
    w: 180,
    h: 90,
  });
  const edge = (source: string, target: string) => ({
    id: `${source}-${target}`,
    source,
    target,
    label: "",
  });
  const { finish } = diagramTask([], [], "A web app with an API");

  it("doesn't send the board when nothing is selected", () => {
    expect(diagramTask(board, [], "A web app").content).toEqual({
      request: "A web app",
      notes: [],
    });
  });

  it("refuses an edge that leads nowhere, and two nodes with one id", () => {
    expect(() => finish({ nodes: [node("a")], edges: [edge("a", "b")] })).toThrow(BadAnswer);
    expect(() => finish({ nodes: [node("a"), node("a", 500)], edges: [] })).toThrow(BadAnswer);
  });

  it("keeps a layout that works", () => {
    const nodes = [node("a"), node("b", 320)];
    expect(finish({ nodes, edges: [edge("a", "b")] }).nodes).toEqual(nodes);
  });

  it("joins two arrows with the same start and end, and keeps an arrow back", () => {
    const { edges } = finish({
      nodes: [node("a"), node("b", 800)],
      edges: [
        { ...edge("a", "b"), id: "1", label: "asks" },
        { ...edge("a", "b"), id: "2", label: "pays" },
        { ...edge("b", "a"), id: "3", label: "answers" },
      ],
    });
    expect(edges.map((e) => [e.id, e.label])).toEqual([
      ["1", "asks, pays"],
      ["3", "answers"],
    ]);
  });

  it("lays colliding boxes out again, following the arrows", () => {
    const nodes = ["db", "web", "api", "cache"].map((id) => node(id, 10, 10));
    const result = finish({
      nodes,
      edges: [edge("web", "api"), edge("api", "db"), edge("api", "cache")],
    });
    expect(overlaps(result.nodes)).toBe(false);
    const x = Object.fromEntries(result.nodes.map((n) => [n.id, n.x]));
    expect(x["web"]).toBeLessThan(x["api"]!);
    expect(x["api"]).toBeLessThan(x["db"]!);
    expect(x["db"]).toBe(x["cache"]);
  });

  it("spreads boxes that stand too close, as a real model placed them", () => {
    const at = (id: string, x: number, y: number) => ({ ...node(id, x, y), label: id });
    const nodes = [
      at("Frontend", 0, 100),
      at("API gateway", 320, 100),
      at("Auth", 640, 0),
      at("Redis", 640, 100),
      at("PostgreSQL", 640, 200),
      at("Worker", 640, 300),
    ];
    const edges = [
      { ...edge("Frontend", "API gateway"), label: "requests" },
      ...["Auth", "Redis", "PostgreSQL", "Worker"].map((id) => edge("API gateway", id)),
    ];
    expect(overlaps(nodes)).toBe(false);
    const placed = finish({ nodes, edges }).nodes;
    expect(overlaps(placed, 60)).toBe(false);
    expect(placed.map((n) => n.id)).toEqual(nodes.map((n) => n.id));
  });

  it("keeps the row of a far target free, so its arrow crosses no box", () => {
    const nodes = ["gateway", "auth", "cache", "worker", "db"].map((id) => node(id));
    const links = [
      edge("gateway", "auth"),
      edge("gateway", "cache"),
      edge("cache", "worker"),
      edge("worker", "db"),
      edge("gateway", "db"),
    ];
    const placed = arrange(nodes, links);
    const db = placed.at(-1)!;
    expect(placed.slice(0, -1).every((n) => n.y + n.h < db.y)).toBe(true);
    expect(placed.every((n) => n.x <= db.x)).toBe(true);
  });

  it("reads from left to right when arrows lead back", () => {
    const nodes = ["reader", "desk", "stock"].map((id) => node(id));
    const placed = arrange(nodes, [
      edge("desk", "reader"),
      edge("reader", "desk"),
      edge("stock", "desk"),
      edge("desk", "stock"),
    ]);
    const xs = placed.map((n) => n.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(new Set(xs).size).toBe(3);
    expect(new Set(placed.map((n) => n.y)).size).toBe(1);
  });

  it("finishes on circles, and never lets boxes overlap", () => {
    const names = Array.from({ length: 60 }, (_, i) => `n${i}`);
    const nodes = names.map((id) => node(id));
    const circle = names.map((id, i) => edge(id, names[(i + 1) % names.length]!));
    const placed = arrange(nodes, circle);
    expect(placed.some((a, i) => placed.slice(i + 1).some((b) => intersects(a, b)))).toBe(false);
    expect(placed.every((n) => Math.abs(n.x) < 100_000 && Math.abs(n.y) < 100_000)).toBe(true);
  });
});

describe("summaries", () => {
  const notes = [
    object("a", "We agreed: Sam fixes the CI cache by Friday"),
    object("b", "Deploy?"),
  ];
  const base = {
    summary: "The team talked about releases.",
    themes: [],
    observations: [],
    decisions: [],
    actionItems: [],
    openQuestions: [],
    blockers: [],
  };
  const action = (over: Partial<SummaryResult["actionItems"][number]>) => ({
    task: "Fix the CI cache",
    owner: null,
    priority: "high" as const,
    origin: "board" as const,
    sourceIds: ["n1"],
    ...over,
  });
  const finish = summaryTask(notes, []).finish;

  it("never sends who wrote a note", () => {
    expect(JSON.stringify(summaryTask(notes, []).content)).not.toContain("Priya");
  });

  it("keeps an owner that the note names, and drops one it doesn't", () => {
    const { actionItems } = finish({
      ...base,
      actionItems: [action({ owner: "Sam" }), action({ owner: "Priya" })],
    });
    expect(actionItems.map((a) => a.owner)).toEqual(["Sam", null]);
    expect(actionItems[0]!.sourceIds).toEqual(["a"]);
  });

  it("marks a task without a note behind it as a suggestion", () => {
    const { actionItems } = finish({ ...base, actionItems: [action({ sourceIds: [] })] });
    expect(actionItems[0]!.origin).toBe("suggested");
  });

  it("refuses a decision that no note states", () => {
    const decide = (sourceIds: string[]) =>
      finish({ ...base, decisions: [{ text: "Sam fixes the cache", sourceIds }] });
    expect(decide(["n1"]).decisions).toEqual(["Sam fixes the cache"]);
    expect(() => decide([])).toThrow(BadAnswer);
    expect(() => decide(["n7"])).toThrow(BadAnswer);
  });
});

describe("the schema sent to the model", () => {
  it("writes an optional owner as a list of types, which every provider understands", () => {
    const text = JSON.stringify(wireSchema(summaryResultSchema));
    expect(text).toContain('"owner":{"type":["string","null"]}');
    expect(text).not.toContain("anyOf");
  });

  it("has only what both providers accept, and allows no extra fields", () => {
    for (const schema of [clusterResultSchema, diagramResultSchema, summaryResultSchema]) {
      const text = JSON.stringify(wireSchema(schema));
      expect(text).not.toMatch(
        /"(maxLength|minLength|pattern|minItems|maxItems|minimum|\$schema)"/,
      );
      const objects = text.match(/"type":"object"/g)!.length;
      expect(text.match(/"additionalProperties":false/g)).toHaveLength(objects);
    }
  });
});
