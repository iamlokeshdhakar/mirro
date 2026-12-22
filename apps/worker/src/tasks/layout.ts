import { intersects } from "@mirro/crdt";
import type { DiagramResult } from "@mirro/schemas";

type Node = DiagramResult["nodes"][number];
type Edge = DiagramResult["edges"][number];

const ROW_GAP = 70;
/** Closer than this, boxes look stuck together and an arrow has no room to bend. */
const MIN_GAP = 40;

/** An arrow bends in the middle, and its text needs one of the halves for itself. */
const gapFor = (edges: readonly Edge[]) =>
  Math.max(140, ...edges.map((e) => 2 * Math.min(140, e.label.length * 9 + 30)));

export function overlaps(nodes: readonly Node[], gap = 0): boolean {
  const wider = (n: Node) => ({ x: n.x - gap, y: n.y - gap, w: n.w + 2 * gap, h: n.h + 2 * gap });
  return nodes.some((a, i) => nodes.slice(i + 1).some((b) => intersects(wider(a), b)));
}

/** Whether boxes touch or nearly do, or an arrow between columns has no room for its text. */
export function isCramped(nodes: readonly Node[], edges: readonly Edge[]): boolean {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const room = gapFor(edges);
  return (
    overlaps(nodes, MIN_GAP) ||
    edges.some((e) => {
      const [a, b] = [byId.get(e.source)!, byId.get(e.target)!];
      const gap = Math.max(b.x - a.x - a.w, a.x - b.x - b.w);
      return gap >= 0 && gap < room;
    })
  );
}

/**
 * The arrows without those that lead back to where the flow came from, such as an answer to a
 * request. What is left has no circle. Nodes without a source come first, then the model's order.
 */
function forwards(nodes: readonly Node[], edges: readonly Edge[]): Edge[] {
  const kept: Edge[] = [];
  const state = new Map<string, "open" | "done">();
  const visit = (id: string) => {
    state.set(id, "open");
    for (const edge of edges.filter((e) => e.source === id)) {
      if (state.get(edge.target) === "open") continue;
      kept.push(edge);
      if (!state.has(edge.target)) visit(edge.target);
    }
    state.set(id, "done");
  };
  const starts = nodes.filter((n) => !edges.some((e) => e.target === n.id));
  for (const { id } of [...starts, ...nodes]) if (!state.has(id)) visit(id);
  return kept;
}

/**
 * Columns from left to right: a node stands one column after the last node that points to it.
 * Arrows then mostly run forwards, and boxes can't overlap.
 */
export function arrange(nodes: readonly Node[], allEdges: readonly Edge[]): Node[] {
  const edges = forwards(nodes, allEdges);
  const column = new Map(nodes.map((n) => [n.id, 0]));
  // Each round moves targets behind their sources. Without a circle, no path is longer than the
  // number of nodes.
  for (let round = 1; round < nodes.length; round++) {
    for (const { source, target } of edges) {
      column.set(target, Math.max(column.get(target)!, column.get(source)! + 1));
    }
  }
  // An arrow that skips a column runs along its target's row. That target gets a row of its own
  // below all others, or else the arrow would run through the boxes in between.
  const skipped = new Set(
    edges.filter((e) => column.get(e.target)! - column.get(e.source)! > 1).map((e) => e.target),
  );
  const count = Math.max(...column.values()) + 1;
  const columns = Array.from({ length: count }, (_, c) =>
    nodes.filter((n) => column.get(n.id) === c),
  );
  const upper = columns.map((group) => group.filter((n) => !skipped.has(n.id)));

  const heightOf = (group: Node[]) =>
    group.reduce((sum, n) => sum + n.h, 0) + ROW_GAP * Math.max(0, group.length - 1);
  const tallest = Math.max(...upper.map(heightOf));
  let nextRow = tallest + ROW_GAP;
  const placed = new Map<string, Node>();
  /** The average height of the boxes that point to this one, so that few arrows cross. */
  const sourceHeight = (n: Node) => {
    const from = edges.flatMap((e) => (e.target === n.id && placed.get(e.source)) || []);
    return from.length ? from.reduce((sum, s) => sum + s.y + s.h / 2, 0) / from.length : 0;
  };
  let x = 0;
  columns.forEach((group, i) => {
    const heights = new Map(group.map((n) => [n, sourceHeight(n)]));
    const row = upper[i]!.sort((a, b) => heights.get(a)! - heights.get(b)!);
    let y = (tallest - heightOf(row)) / 2;
    for (const node of row) {
      placed.set(node.id, { ...node, x, y });
      y += node.h + ROW_GAP;
    }
    for (const node of group.filter((n) => skipped.has(n.id))) {
      placed.set(node.id, { ...node, x, y: nextRow });
      nextRow += node.h + ROW_GAP;
    }
    x += Math.max(...group.map((n) => n.w)) + gapFor(allEdges);
  });
  return nodes.map((n) => placed.get(n.id)!);
}
