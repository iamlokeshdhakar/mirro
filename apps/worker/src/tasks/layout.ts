import { intersects } from "@mirro/crdt";
import type { DiagramResult } from "@mirro/schemas";

type Node = DiagramResult["nodes"][number];
type Edge = DiagramResult["edges"][number];

const COLUMN_GAP = 140;
const ROW_GAP = 70;

export function overlaps(nodes: readonly Node[]): boolean {
  return nodes.some((a, i) => nodes.slice(i + 1).some((b) => intersects(a, b)));
}

/**
 * Columns from left to right: a node stands one column after the last node that points to it.
 * Arrows then mostly run forwards, and boxes can't overlap.
 */
export function arrange(nodes: readonly Node[], edges: readonly Edge[]): Node[] {
  const column = new Map(nodes.map((n) => [n.id, 0]));
  // Each round moves targets behind their sources. In a circle that would never end, hence the
  // limit: without a circle, no path is longer than the number of nodes.
  for (let round = 1; round < nodes.length; round++) {
    let moved = false;
    for (const { source, target } of edges) {
      const next = column.get(source)! + 1;
      if (next > column.get(target)! && next < nodes.length) {
        column.set(target, next);
        moved = true;
      }
    }
    if (!moved) break;
  }
  // A circle leaves gaps, so the columns are numbered again without them.
  const used = [...new Set(column.values())].sort((a, b) => a - b);
  const columns = used.map((c) => nodes.filter((n) => column.get(n.id) === c));

  const heightOf = (group: Node[]) =>
    group.reduce((sum, n) => sum + n.h, 0) + ROW_GAP * (group.length - 1);
  const tallest = Math.max(...columns.map(heightOf));
  const placed = new Map<string, Node>();
  let x = 0;
  for (const group of columns) {
    let y = (tallest - heightOf(group)) / 2;
    for (const node of group) {
      placed.set(node.id, { ...node, x, y });
      y += node.h + ROW_GAP;
    }
    x += Math.max(...group.map((n) => n.w)) + COLUMN_GAP;
  }
  return nodes.map((n) => placed.get(n.id)!);
}
