import { readFileSync } from "node:fs";
import type { AiJobType } from "@mirro/schemas";

const read = (name: string) =>
  readFileSync(new URL(`./${name}.md`, import.meta.url), "utf8").trim();

// Read at start-up, so a missing file stops the worker right away and not at the first job.
const shared = read("shared");
export const PROMPTS: Record<AiJobType, string> = {
  cluster: `${read("cluster")}\n\n${shared}`,
  diagram: `${read("diagram")}\n\n${shared}`,
  summary: `${read("summary")}\n\n${shared}`,
};
