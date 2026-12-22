import { z } from "zod";
import { colorSchema, objectIdSchema } from "./objects.ts";

export const AI_JOB_TYPES = ["cluster", "diagram", "summary"] as const;
export const aiJobTypeSchema = z.enum(AI_JOB_TYPES);
export type AiJobType = z.infer<typeof aiJobTypeSchema>;

export type AiJobStatus = "queued" | "processing" | "completed" | "failed";

/** What a user asks for. objectIds narrows the job to a selection; empty means the whole board. */
export const createAiJobSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("cluster"), objectIds: z.array(objectIdSchema).max(500).default([]) }),
  z.object({ type: z.literal("summary"), objectIds: z.array(objectIdSchema).max(500).default([]) }),
  z
    .object({
      type: z.literal("diagram"),
      prompt: z.string().trim().max(4_000).default(""),
      objectIds: z.array(objectIdSchema).max(500).default([]),
    })
    .refine((v) => v.prompt.length > 0 || v.objectIds.length > 0, {
      message: "Describe the diagram or select some notes",
      path: ["prompt"],
    }),
]);
export type CreateAiJobInput = z.infer<typeof createAiJobSchema>;

export const clusterResultSchema = z.object({
  clusters: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(80),
        summary: z.string().trim().max(400),
        objectIds: z.array(objectIdSchema).min(1),
        suggestedColor: colorSchema,
      }),
    )
    .max(20),
  unassignedObjectIds: z.array(objectIdSchema),
});
export type ClusterResult = z.infer<typeof clusterResultSchema>;

export const diagramResultSchema = z.object({
  nodes: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        type: z.enum(["rect", "ellipse", "sticky", "text"]),
        label: z.string().trim().min(1).max(200),
        x: z.number().min(-100_000).max(100_000),
        y: z.number().min(-100_000).max(100_000),
        w: z.number().min(40).max(1_000),
        h: z.number().min(30).max(1_000),
      }),
    )
    .min(1)
    .max(60),
  edges: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        source: z.string().min(1).max(64),
        target: z.string().min(1).max(64),
        label: z.string().max(80),
      }),
    )
    .max(120),
});
export type DiagramResult = z.infer<typeof diagramResultSchema>;

const sourceIds = z.array(objectIdSchema).max(20);

export const summaryResultSchema = z.object({
  summary: z.string().trim().min(1).max(3_000),
  themes: z
    .array(
      z.object({
        title: z.string().max(120),
        description: z.string().max(600),
        sourceIds,
      }),
    )
    .max(15),
  observations: z.array(z.string().max(500)).max(20),
  /** Only what the board states as decided. */
  decisions: z.array(z.string().max(500)).max(20),
  actionItems: z
    .array(
      z.object({
        task: z.string().max(500),
        owner: z.string().max(120).nullable(),
        priority: z.enum(["high", "medium", "low"]),
        /** "board" when a note says it, "suggested" when the model proposes it. */
        origin: z.enum(["board", "suggested"]),
        sourceIds,
      }),
    )
    .max(30),
  openQuestions: z.array(z.string().max(500)).max(20),
  blockers: z.array(z.string().max(500)).max(20),
});
export type SummaryResult = z.infer<typeof summaryResultSchema>;

export interface AiResultByType {
  cluster: ClusterResult;
  diagram: DiagramResult;
  summary: SummaryResult;
}

/** One AI job as the API returns it. */
export interface AiJobView {
  id: string;
  boardId: string;
  userId: string;
  type: AiJobType;
  status: AiJobStatus;
  input: unknown;
  result: AiResultByType[AiJobType] | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}
