import type { BoardObject } from "@mirro/schemas";
import type { z } from "zod";
import { JobError } from "../model/errors.ts";

/** One question to the model: what to send, what shape to expect, and what to make of the answer. */
export interface Task<Answer, Result> {
  content: unknown;
  schema: z.ZodType<Answer>;
  /** Checks what a schema can't, and turns the answer into the result that is stored. */
  finish(answer: Answer): Result;
}

/** An answer that has the right shape and still makes no sense. */
export class BadAnswer extends Error {}

const MAX_CHARACTERS = 60_000;

/**
 * Gives the notes short names (n1, n2 ...) for the model. A model copies "n12" reliably and a
 * long random id less so. It also means that an id the model makes up can't match a real one:
 * only names handed out here can be turned back.
 */
export class Notes {
  private readonly idByName = new Map<string, string>();
  readonly forModel: { id: string; type: string; text: string }[];

  constructor(objects: readonly BoardObject[]) {
    this.forModel = objects.map((o, i) => {
      const name = `n${i + 1}`;
      this.idByName.set(name, o.id);
      return { id: name, type: o.type, text: o.text.trim() };
    });
    // Leaving some notes out without a word would give an answer that looks complete and isn't.
    if (this.forModel.reduce((sum, n) => sum + n.text.length, 0) > MAX_CHARACTERS) {
      throw new JobError("That is too much text for one request. Select fewer notes.", {
        retry: false,
      });
    }
  }

  /** Throws when the model names a note that doesn't exist. */
  toIds(names: readonly string[]): string[] {
    return [...new Set(names)].map((name) => {
      const id = this.idByName.get(name);
      if (!id) throw new BadAnswer(`unknown note ${name}`);
      return id;
    });
  }

  /** Text of the named notes, to check a claim against. */
  textOf(names: readonly string[]): string {
    return this.forModel
      .filter((n) => names.includes(n.id))
      .map((n) => n.text)
      .join("\n");
  }
}

const withText = (o: BoardObject) => o.text.trim() !== "";

/** The selected objects, or all of them when nothing was selected. */
export function inScope(
  objects: readonly BoardObject[],
  objectIds: readonly string[],
  types: readonly BoardObject["type"][],
): BoardObject[] {
  const chosen = new Set(objectIds);
  return objects.filter(
    (o) => types.includes(o.type) && withText(o) && (chosen.size === 0 || chosen.has(o.id)),
  );
}
