import { clusterResultSchema, type BoardObject, type ClusterResult } from "@mirro/schemas";
import { JobError } from "../model/errors.ts";
import { BadAnswer, inScope, Notes, type Task } from "./task.ts";

export function clusterTask(
  objects: readonly BoardObject[],
  objectIds: readonly string[],
): Task<ClusterResult, ClusterResult> {
  const notes = new Notes(inScope(objects, objectIds, ["sticky"]));
  if (notes.forModel.length < 2) {
    throw new JobError("Add at least two notes with text first.", { retry: false });
  }
  return {
    content: { notes: notes.forModel.map(({ id, text }) => ({ id, text })) },
    schema: clusterResultSchema,
    finish(answer) {
      const used = new Set<string>();
      const clusters = answer.clusters.map((cluster) => {
        const ids = notes.toIds(cluster.objectIds);
        for (const id of ids) {
          if (used.has(id)) throw new BadAnswer("a note is in two groups");
          used.add(id);
        }
        return { ...cluster, objectIds: ids };
      });
      notes.toIds(answer.unassignedObjectIds); // only to check that they exist
      // Worked out here and not taken from the answer, so no note can go missing.
      const unassignedObjectIds = notes
        .toIds(notes.forModel.map((n) => n.id))
        .filter((id) => !used.has(id));
      return { clusters, unassignedObjectIds };
    },
  };
}
