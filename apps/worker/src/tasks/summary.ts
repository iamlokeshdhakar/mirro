import { summaryResultSchema, type BoardObject, type SummaryResult } from "@mirro/schemas";
import { z } from "zod";
import { JobError } from "../model/errors.ts";
import { BadAnswer, inScope, Notes, type Task } from "./task.ts";

/** What the model answers. Unlike in the result, a decision has to name the notes that state it. */
const answerSchema = summaryResultSchema.extend({
  decisions: z
    .array(
      z.object({ text: z.string().trim().min(1).max(500), sourceIds: z.array(z.string()).max(20) }),
    )
    .max(20),
});
type Answer = z.infer<typeof answerSchema>;

export function summaryTask(
  objects: readonly BoardObject[],
  objectIds: readonly string[],
): Task<Answer, SummaryResult> {
  // Names of authors stay out: they aren't needed, and one could end up as an "owner".
  const notes = new Notes(
    inScope(objects, objectIds, ["sticky", "text", "rect", "ellipse", "frame"]),
  );
  if (notes.forModel.length === 0) {
    throw new JobError("There is no text on this board to summarize yet.", { retry: false });
  }
  return {
    content: { notes: notes.forModel },
    schema: answerSchema,
    finish(answer) {
      return {
        ...answer,
        themes: answer.themes.map((t) => ({ ...t, sourceIds: notes.toIds(t.sourceIds) })),
        decisions: answer.decisions.map((d) => {
          if (d.sourceIds.length === 0) throw new BadAnswer("a decision without a note behind it");
          notes.toIds(d.sourceIds);
          return d.text;
        }),
        actionItems: answer.actionItems.map((item) => {
          const sourceIds = notes.toIds(item.sourceIds);
          const text = notes.textOf(item.sourceIds).toLowerCase();
          // An owner has to stand in the notes the task comes from. Otherwise nobody owns it yet.
          const owner = item.owner?.trim();
          return {
            ...item,
            sourceIds,
            owner: owner && text.includes(owner.toLowerCase()) ? owner : null,
            // Nor can a task be "from the board" without a note that it is from.
            origin: sourceIds.length === 0 ? ("suggested" as const) : item.origin,
          };
        }),
      };
    },
  };
}
