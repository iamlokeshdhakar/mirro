import { diagramResultSchema, type BoardObject, type DiagramResult } from "@mirro/schemas";
import { JobError } from "../model/errors.ts";
import { arrange, isCramped } from "./layout.ts";
import { BadAnswer, inScope, Notes, type Task } from "./task.ts";

export function diagramTask(
  objects: readonly BoardObject[],
  objectIds: readonly string[],
  prompt: string,
): Task<DiagramResult, DiagramResult> {
  // Without a selection the description stands alone: the rest of the board isn't sent.
  const selected = objectIds.length > 0;
  const notes = new Notes(
    selected ? inScope(objects, objectIds, ["sticky", "rect", "ellipse", "text"]) : [],
  );
  if (!prompt && notes.forModel.length === 0) {
    throw new JobError("Describe the diagram, or select notes with text.", { retry: false });
  }
  return {
    content: { request: prompt || null, notes: notes.forModel },
    schema: diagramResultSchema,
    finish({ nodes, edges }) {
      const ids = new Set(nodes.map((n) => n.id));
      if (ids.size !== nodes.length) throw new BadAnswer("two nodes share an id");
      for (const edge of edges) {
        if (!ids.has(edge.source) || !ids.has(edge.target)) {
          throw new BadAnswer(`edge ${edge.id} leads to a node that doesn't exist`);
        }
      }
      const links = joinDoubles(edges.filter((e) => e.source !== e.target));
      // Models are good at naming parts and poor at arithmetic. If boxes collide or stand too
      // close, the whole diagram is laid out again by code.
      return { nodes: isCramped(nodes, links) ? arrange(nodes, links) : nodes, edges: links };
    },
  };
}

/** Two arrows with the same start and end would lie on top of each other, so they become one. */
function joinDoubles(edges: DiagramResult["edges"]): DiagramResult["edges"] {
  const joined = new Map<string, DiagramResult["edges"][number]>();
  for (const edge of edges) {
    const key = JSON.stringify([edge.source, edge.target]);
    const first = joined.get(key);
    const labels = new Set([first?.label, edge.label].filter(Boolean));
    joined.set(key, { ...(first ?? edge), label: [...labels].join(", ").slice(0, 80) });
  }
  return [...joined.values()];
}
