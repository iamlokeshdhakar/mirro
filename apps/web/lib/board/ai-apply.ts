import { boundsOf, type Rect } from "@mirro/crdt";
import type {
  BoardObject,
  ClusterResult,
  CreateObjectInput,
  DiagramResult,
  SummaryResult,
} from "@mirro/schemas";

// Turns an AI result into ordinary board changes. It runs in the browser of the person who
// presses "Apply", with that person's permissions: the AI itself never writes to a board.

const GAP = 24;
const TITLE_SPACE = 24;
const BLOCK_GAP = 80;
const FRAMES_PER_ROW = 3;

/** To the right of everything, so nothing that is already there gets covered. */
function freeSpot(objects: readonly BoardObject[]) {
  const bounds = boundsOf(objects);
  return bounds ? { x: bounds.x + bounds.w + BLOCK_GAP * 2, y: bounds.y } : { x: 0, y: 0 };
}

export interface ClusterChange {
  frames: CreateObjectInput[];
  patches: { id: string; patch: { x?: number; y?: number; style?: { fill: string } } }[];
}

/** Notes keep their text and size. Only their position and, if wanted, their color change. */
export function planClusters(
  result: ClusterResult,
  objects: readonly BoardObject[],
  options: { arrange: boolean; recolor: boolean },
): ClusterChange {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const start = freeSpot(objects);
  const change: ClusterChange = { frames: [], patches: [] };
  let x = start.x;
  let y = start.y;
  let rowHeight = 0;

  result.clusters.forEach((cluster, index) => {
    // Notes that were deleted while the AI was working are left out.
    const notes = cluster.objectIds.map((id) => byId.get(id)).filter((o) => o !== undefined);
    if (notes.length === 0) return;
    const style = options.recolor ? { style: { fill: cluster.suggestedColor } } : {};
    if (!options.arrange) {
      change.patches.push(...notes.map((n) => ({ id: n.id, patch: style })));
      return;
    }
    if (index > 0 && index % FRAMES_PER_ROW === 0) {
      x = start.x;
      y += rowHeight + BLOCK_GAP;
      rowHeight = 0;
    }
    const columns = Math.ceil(Math.sqrt(notes.length));
    const cellW = Math.max(...notes.map((n) => n.w)) + GAP;
    const cellH = Math.max(...notes.map((n) => n.h)) + GAP;
    const rows = Math.ceil(notes.length / columns);
    const frame: Rect = { x, y, w: columns * cellW + GAP, h: rows * cellH + GAP + TITLE_SPACE };
    change.frames.push({ type: "frame", ...frame, text: cluster.title });
    notes.forEach((note, i) => {
      const position = {
        x: x + GAP + (i % columns) * cellW,
        y: y + GAP + TITLE_SPACE + Math.floor(i / columns) * cellH,
      };
      change.patches.push({ id: note.id, patch: { ...position, ...style } });
    });
    x += frame.w + BLOCK_GAP;
    rowHeight = Math.max(rowHeight, frame.h);
  });
  return change;
}

/** The connectors of a diagram. Arrows there and back share a line, so they become one of both. */
export function linksOf({ edges }: DiagramResult) {
  type Link = { source: string; target: string; label: string; arrow: "end" | "both" };
  const links: Link[] = [];
  for (const { source, target, label } of edges) {
    const there = links.find((l) => l.source === target && l.target === source);
    if (there) {
      there.arrow = "both";
      there.label = [there.label, label].filter(Boolean).join(" / ");
    } else {
      links.push({ source, target, label, arrow: "end" });
    }
  }
  return links;
}

export function planDiagram(
  result: DiagramResult,
  objects: readonly BoardObject[],
  jobId: string,
): { id: string; input: CreateObjectInput }[] {
  const bounds = boundsOf(result.nodes)!;
  const spot = freeSpot(objects);
  const ids = new Map(result.nodes.map((n) => [n.id, crypto.randomUUID() as string]));
  const metadata = { aiJobId: jobId };
  // Arrows from one box share their first part, and arrows to one box their last. The text goes
  // where an arrow is alone, or else several texts would lie on top of each other.
  const all = linksOf(result);
  const links = all.map((link) => {
    const several = all.filter((o) => o.target === link.target).length > 1;
    const labelAt = link.arrow === "both" ? "middle" : several ? "start" : "end";
    return { ...link, labelAt } as const;
  });
  // A text at the start lies where other arrows pass, so its arrow is drawn on top of them.
  links.sort((a, b) => Number(a.labelAt === "start") - Number(b.labelAt === "start"));
  return [
    ...result.nodes.map((n) => ({
      id: ids.get(n.id)!,
      input: {
        type: n.type,
        x: Math.round(n.x - bounds.x + spot.x),
        y: Math.round(n.y - bounds.y + spot.y),
        w: Math.round(n.w),
        h: Math.round(n.h),
        text: n.label,
        metadata,
      },
    })),
    ...links.map(({ source, target, label, arrow, labelAt }) => ({
      id: crypto.randomUUID() as string,
      input: {
        type: "connector" as const,
        x: spot.x,
        y: spot.y,
        text: label,
        style: { route: "elbow" as const, arrow, labelAt },
        metadata: { ...metadata, sourceId: ids.get(source)!, targetId: ids.get(target)! },
      },
    })),
  ];
}

export function summaryToMarkdown(title: string, s: SummaryResult): string {
  const list = (heading: string, items: string[]) =>
    items.length ? `## ${heading}\n\n${items.map((i) => `- ${i}`).join("\n")}\n` : "";
  return [
    `# ${title}\n`,
    `${s.summary}\n`,
    list(
      "Themes",
      s.themes.map((t) => `**${t.title}**: ${t.description}`),
    ),
    list("Observations", s.observations),
    list("Decisions", s.decisions),
    list(
      "Action items",
      s.actionItems.map((a) => {
        const notes = [
          a.priority,
          a.owner && `owner: ${a.owner}`,
          a.origin === "suggested" && "AI suggestion",
        ];
        return `${a.task} (${notes.filter(Boolean).join(", ")})`;
      }),
    ),
    list("Open questions", s.openQuestions),
    list("Blockers", s.blockers),
  ]
    .filter(Boolean)
    .join("\n");
}
