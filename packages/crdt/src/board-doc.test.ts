import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  addComment,
  createObject,
  deleteObjects,
  getTitle,
  objectsOf,
  ObjectNotFoundError,
  readComments,
  readObjects,
  replaceText,
  setTitle,
  updateObject,
} from "./board-doc.ts";
import { connectorPoints, intersects } from "./geometry.ts";
import { recoverDocument, sameState } from "./recovery.ts";

const ana = { id: "ana", name: "Ana" };
const sticky = (text = "note", x = 0) => ({
  type: "sticky" as const,
  x,
  y: 0,
  w: 100,
  h: 100,
  text,
});

/** Exchanges whatever each side is missing, like a reconnect does. */
function sync(...docs: Y.Doc[]) {
  for (const from of docs)
    for (const to of docs)
      if (from !== to) Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));
}
function pair() {
  const [a, b] = [new Y.Doc(), new Y.Doc()];
  return { a, b };
}

describe("board mutations", () => {
  it("fills in defaults and records who made it", () => {
    const doc = new Y.Doc();
    const id = createObject(doc, { type: "rect", x: 1, y: 2 }, ana);
    expect(readObjects(doc)).toMatchObject([
      {
        id,
        type: "rect",
        x: 1,
        y: 2,
        w: 200,
        h: 120,
        text: "",
        createdBy: "ana",
        metadata: { authorName: "Ana" },
      },
    ]);
  });

  it("does nothing when an id is created twice", () => {
    const doc = new Y.Doc();
    createObject(doc, sticky("first"), ana, "same");
    createObject(doc, sticky("second"), ana, "same");
    expect(readObjects(doc).map((o) => o.text)).toEqual(["first"]);
  });

  it("rejects unknown objects, a changed type and an empty size", () => {
    const doc = new Y.Doc();
    const id = createObject(doc, sticky(), ana);
    expect(() => updateObject(doc, "nope", { x: 1 })).toThrow(ObjectNotFoundError);
    expect(() => updateObject(doc, id, { type: "rect" })).toThrow("can't be changed");
    expect(() => updateObject(doc, id, { w: 0 })).toThrow("greater than 0");
  });

  it("deletes the connectors attached to a deleted object", () => {
    const doc = new Y.Doc();
    const a = createObject(doc, sticky("a"), ana);
    const b = createObject(doc, sticky("b", 300), ana);
    createObject(
      doc,
      { type: "connector", x: 0, y: 0, metadata: { sourceId: a, targetId: b } },
      ana,
    );
    deleteObjects(doc, [a]);
    expect(readObjects(doc).map((o) => o.id)).toEqual([b]);
  });

  it("skips entries that a broken client wrote", () => {
    const doc = new Y.Doc();
    createObject(doc, sticky("fine"), ana);
    objectsOf(doc).set("junk", "not an object" as never);
    objectsOf(doc).set("odd", new Y.Map(Object.entries({ type: "sticky", x: NaN, text: 5 })));
    expect(readObjects(doc)).toHaveLength(2);
    expect(readObjects(doc).find((o) => o.id === "odd")).toMatchObject({ x: 0, text: "" });
  });

  it("stores titles and comments", () => {
    const doc = new Y.Doc();
    expect(getTitle(doc)).toBeNull();
    setTitle(doc, "Retro");
    addComment(doc, { objectId: null, text: "Hi" }, ana);
    expect(getTitle(doc)).toBe("Retro");
    expect(readComments(doc)).toMatchObject([{ text: "Hi", authorName: "Ana", resolved: false }]);
  });
});

describe("concurrent edits", () => {
  it("keeps changes to different properties of the same object", () => {
    const { a, b } = pair();
    const id = createObject(a, sticky(), ana);
    sync(a, b);
    updateObject(a, id, { x: 50, style: { fill: "#FDE68A" } });
    updateObject(b, id, { w: 300, style: { bold: true } });
    sync(a, b);
    expect(readObjects(a)[0]).toMatchObject({
      x: 50,
      w: 300,
      style: { fill: "#FDE68A", bold: true },
    });
    expect(readObjects(a)).toEqual(readObjects(b));
  });

  it("keeps both people's letters in the same note", () => {
    const { a, b } = pair();
    const id = createObject(a, sticky("ship it"), ana);
    sync(a, b);
    updateObject(a, id, { text: "please ship it" });
    updateObject(b, id, { text: "ship it on Friday" });
    sync(a, b);
    expect(readObjects(a)[0]!.text).toBe("please ship it on Friday");
  });

  it("agrees on one position when two people move the same object", () => {
    const { a, b } = pair();
    const id = createObject(a, sticky(), ana);
    sync(a, b);
    updateObject(a, id, { x: 10, y: 11 });
    updateObject(b, id, { x: 20, y: 21 });
    sync(a, b);
    const { x, y } = readObjects(a)[0]!;
    expect([
      [10, 11],
      [20, 21],
    ]).toContainEqual([x, y]);
    expect(readObjects(b)[0]).toMatchObject({ x, y });
  });

  it("lets a deletion win over an edit", () => {
    const { a, b } = pair();
    const id = createObject(a, sticky(), ana);
    sync(a, b);
    deleteObjects(a, [id]);
    updateObject(b, id, { text: "too late" });
    sync(a, b);
    expect(readObjects(a)).toEqual([]);
    expect(readObjects(b)).toEqual([]);
  });

  it("ends in the same state for any order and repetition of updates", () => {
    const source = new Y.Doc();
    const updates: Uint8Array[] = [];
    source.on("update", (u: Uint8Array) => updates.push(u));
    const ids = Array.from({ length: 8 }, (_, i) => createObject(source, sticky(`n${i}`, i), ana));
    ids.forEach((id, i) => updateObject(source, id, { text: `edited ${i}`, y: i }));
    deleteObjects(source, [ids[3]!]);
    const expected = readObjects(source);
    for (let round = 0; round < 10; round++) {
      const shuffled = [...updates, ...updates].sort(() => Math.random() - 0.5);
      const doc = new Y.Doc();
      shuffled.forEach((u) => Y.applyUpdate(doc, u));
      expect(readObjects(doc)).toEqual(expected);
    }
  });
});

describe("replaceText", () => {
  it.each([
    ["", "abc"],
    ["abc", ""],
    ["aaa", "aa"],
    ["hello world", "hello brave world"],
    ["👍🏽 ok", "👎🏽 ok"],
    ["a😀b", "a😁b"],
  ])("turns %j into %j", (before, after) => {
    const doc = new Y.Doc();
    const text = doc.getText();
    text.insert(0, before);
    replaceText(text, after);
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    expect(copy.getText().toString()).toBe(after);
  });
});

describe("connectors", () => {
  const doc = new Y.Doc();
  const a = createObject(doc, { ...sticky("a"), type: "rect" }, ana);
  const b = createObject(doc, { ...sticky("b", 300), type: "rect" }, ana);
  const line = createObject(
    doc,
    { type: "connector", x: 5, y: 5, w: 1, h: 1, metadata: { sourceId: a, targetId: b } },
    ana,
  );
  const find = (id: string) => readObjects(doc).find((o) => o.id === id)!;

  it("runs from edge to edge and follows a moved object", () => {
    expect(find(line)).toMatchObject({ x: 100, y: 50, w: 200, h: 0 });
    updateObject(doc, b, { x: 500 });
    expect(find(line)).toMatchObject({ x: 100, y: 50, w: 400, h: 0 });
  });

  it("falls back to its own position when an object is gone", () => {
    const free = connectorPoints({ ...find(line), x: 1, y: 2, w: 3, h: 4 }, undefined, undefined);
    expect(free).toEqual([
      { x: 1, y: 2 },
      { x: 4, y: 6 },
    ]);
  });

  it("leads an elbow through the gap between columns, not across a box in the way", () => {
    const box = (x: number, y: number) => ({ ...sticky("", x), y, w: 180, h: 90 });
    const [from, between, to] = [box(0, 0), box(380, 160), box(380, 320)].map((input) =>
      createObject(doc, input, ana),
    );
    const metadata = { sourceId: from!, targetId: to! };
    const style = { route: "elbow" as const };
    const id = createObject(doc, { type: "connector", x: 0, y: 0, style, metadata }, ana);
    const points = connectorPoints(find(id), find(from!), find(to!));
    const middle = find(between!);
    points.slice(1).forEach((b, i) => {
      const a = points[i]!;
      expect(intersects({ x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }, middle)).toBe(false);
    });
  });

  it("bends an elbow at right angles only", () => {
    updateObject(doc, b, { x: 500, y: 400 });
    updateObject(doc, line, { style: { route: "elbow" } });
    const points = connectorPoints(find(line), find(a), find(b));
    points.slice(1).forEach((p, i) => {
      expect(p.x === points[i]!.x || p.y === points[i]!.y).toBe(true);
    });
  });
});

describe("recovery", () => {
  it("restores a snapshot plus later updates, and reports damage", () => {
    const doc = new Y.Doc();
    createObject(doc, sticky("one"), ana);
    const snapshot = Y.encodeStateAsUpdate(doc);
    const before = Y.encodeStateVector(doc);
    createObject(doc, sticky("two"), ana);
    const later = Y.encodeStateAsUpdate(doc, before);
    const recovered = recoverDocument(snapshot, [
      { id: 1n, data: later },
      { id: 2n, data: new Uint8Array([9, 9, 9]) },
    ]);
    expect(readObjects(recovered.doc)).toEqual(readObjects(doc));
    expect(recovered).toMatchObject({ corruptIds: [2n], hasGaps: false });
    expect(recoverDocument(null, [{ id: 1n, data: later }]).hasGaps).toBe(true);
  });

  it("compares states by content, deletions included", () => {
    const doc = new Y.Doc();
    const id = createObject(doc, sticky(), ana);
    const before = Y.encodeStateAsUpdate(doc);
    expect(sameState(before, Y.encodeStateAsUpdate(doc))).toBe(true);
    deleteObjects(doc, [id]);
    expect(sameState(before, Y.encodeStateAsUpdate(doc))).toBe(false);
  });
});
