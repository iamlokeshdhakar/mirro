import { boundsOf, contains, createObject, intersects, readObjects } from "@mirro/crdt";
import type { SummaryResult } from "@mirro/schemas";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { planClusters, planDiagram, summaryToMarkdown } from "./ai-apply";

const me = { id: "me", name: "Me" };
function board(count: number) {
  const doc = new Y.Doc();
  const ids = Array.from({ length: count }, (_, i) =>
    createObject(doc, { type: "sticky", x: i * 10, y: 0, w: 200, h: 150, text: `n${i}` }, me),
  );
  return { objects: readObjects(doc), ids };
}
const cluster = (title: string, objectIds: string[]) => ({
  title,
  summary: "",
  objectIds,
  suggestedColor: "#BBF7D0",
});

describe("clusters", () => {
  const { objects, ids } = board(9);
  const result = {
    clusters: [
      cluster("A", ids.slice(0, 5)),
      cluster("B", ids.slice(5, 8)),
      cluster("C", ["deleted"]),
      cluster("D", [ids[8]!]),
    ],
    unassignedObjectIds: [],
  };

  it("puts each note inside its frame, with nothing overlapping", () => {
    const { frames, patches } = planClusters(result, objects, { arrange: true, recolor: false });
    expect(frames.map((f) => f.text)).toEqual(["A", "B", "D"]);
    expect(patches).toHaveLength(9);
    const rects = patches.map((p) => ({ x: p.patch.x!, y: p.patch.y!, w: 200, h: 150 }));
    rects.forEach((r, i) => {
      expect(frames.filter((f) => contains({ ...f, w: f.w!, h: f.h! }, r))).toHaveLength(1);
      rects.slice(i + 1).forEach((other) => expect(intersects(r, other)).toBe(false));
    });
    const old = boundsOf(objects)!;
    frames.forEach((f) => expect(f.x).toBeGreaterThan(old.x + old.w));
    expect(patches.some((p) => "style" in p.patch || "text" in p.patch)).toBe(false);
  });

  it("can only recolor", () => {
    const { frames, patches } = planClusters(result, objects, { arrange: false, recolor: true });
    expect(frames).toEqual([]);
    expect(patches[0]).toEqual({ id: ids[0], patch: { style: { fill: "#BBF7D0" } } });
  });
});

it("turns a diagram into connected board objects", () => {
  const { objects } = board(1);
  const node = (id: string, x: number) => ({
    id,
    type: "rect" as const,
    label: id,
    x,
    y: 0,
    w: 180,
    h: 90,
  });
  const plan = planDiagram(
    {
      nodes: [node("web", -500), node("api", 0)],
      edges: [{ id: "e", source: "web", target: "api", label: "HTTP" }],
    },
    objects,
    "job",
  );
  const doc = new Y.Doc();
  plan.forEach(({ id, input }) => createObject(doc, input, me, id));
  const all = readObjects(doc);
  const find = (text: string) => all.find((o) => o.text === text)!;
  expect(find("HTTP").metadata).toMatchObject({
    sourceId: find("web").id,
    targetId: find("api").id,
  });
  expect(find("HTTP").w).toBe(320); // from the edge of one box to the edge of the other
});

it("makes one connector of arrows there and back, and keeps texts apart", () => {
  const node = (id: string, x: number) => ({
    id,
    type: "rect" as const,
    label: id,
    x,
    y: 0,
    w: 180,
    h: 90,
  });
  const edge = (source: string, target: string, label: string) => ({
    id: label,
    source,
    target,
    label,
  });
  const nodes = [node("reader", 0), node("desk", 500), node("stock", 1000)];
  const edges = [
    edge("stock", "desk", "count"),
    edge("reader", "desk", "asks"),
    edge("desk", "reader", "answers"),
  ];
  const plan = planDiagram({ nodes, edges }, [], "job");
  const connectors = plan.map((p) => p.input).filter((o) => o.type === "connector");
  expect(connectors.map((c) => [c.text, c.style])).toEqual([
    ["asks / answers", { route: "elbow", arrow: "both", labelAt: "middle" }],
    ["count", { route: "elbow", arrow: "end", labelAt: "start" }],
  ]);
});

it("marks suggestions in the exported summary", () => {
  const summary: SummaryResult = {
    summary: "Fine.",
    themes: [],
    observations: [],
    decisions: ["Ship it"],
    actionItems: [
      { task: "Test", owner: null, priority: "high", origin: "suggested", sourceIds: [] },
    ],
    openQuestions: [],
    blockers: [],
  };
  const text = summaryToMarkdown("Retro", summary);
  expect(text).toContain("- Test (high, AI suggestion)");
  expect(text).not.toContain("Blockers");
});
