import { z } from "zod";

export const OBJECT_TYPES = ["sticky", "rect", "ellipse", "text", "connector", "frame"] as const;
export const objectTypeSchema = z.enum(OBJECT_TYPES);
export type ObjectType = z.infer<typeof objectTypeSchema>;

export const MAX_COORDINATE = 10_000_000;
export const MAX_SIZE = 100_000;
export const MAX_TEXT_LENGTH = 10_000;

const coordinate = z.number().min(-MAX_COORDINATE).max(MAX_COORDINATE);
// Zero is allowed so that a perfectly horizontal or vertical connector is valid.
const size = z.number().min(-MAX_SIZE).max(MAX_SIZE);
const text = z.string().max(MAX_TEXT_LENGTH);

/** Hex only: styles come from other people, so arbitrary CSS never reaches the page. */
export const colorSchema = z
  .string()
  .regex(/^(#[0-9a-fA-F]{6}|transparent)$/, "Use a 6-digit hex color or 'transparent'");

export const styleSchema = z.object({
  fill: colorSchema.optional(),
  stroke: colorSchema.optional(),
  strokeWidth: z.number().min(0).max(20).optional(),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]).optional(),
  textColor: colorSchema.optional(),
  fontSize: z.number().min(8).max(200).optional(),
  textAlign: z.enum(["left", "center", "right"]).optional(),
  bold: z.boolean().optional(),
  // Connectors only.
  route: z.enum(["straight", "elbow"]).optional(),
  arrow: z.enum(["none", "end", "both"]).optional(),
  /** Where the text sits on the line. */
  labelAt: z.enum(["start", "middle", "end"]).optional(),
});
export type ObjectStyle = z.infer<typeof styleSchema>;

export const objectIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "Invalid object id");

export const metadataSchema = z.object({
  /** Connector ends. When unset, that end is the free point given by x, y, w, h. */
  sourceId: objectIdSchema.nullable().optional(),
  targetId: objectIdSchema.nullable().optional(),
  /** Display name of the creator, kept so attribution survives an account deletion. */
  authorName: z.string().max(120).optional(),
  /** The AI job that proposed this object, when there was one. */
  aiJobId: z.string().max(64).optional(),
});
export type ObjectMetadata = z.infer<typeof metadataSchema>;

export interface BoardObject {
  id: string;
  type: ObjectType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  /** Stacking order. Ties are broken by id, so every client draws the same order. */
  z: number;
  style: ObjectStyle;
  metadata: ObjectMetadata;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export const DEFAULT_SIZE: Record<ObjectType, { w: number; h: number }> = {
  sticky: { w: 200, h: 200 },
  rect: { w: 200, h: 120 },
  ellipse: { w: 180, h: 120 },
  text: { w: 240, h: 40 },
  connector: { w: 200, h: 0 },
  frame: { w: 640, h: 420 },
};

/** Only a connector may point up or left, which it does with a negative size. */
function checkSize(
  value: { w?: number | undefined; h?: number | undefined },
  type: ObjectType | undefined,
  issue: (key: "w" | "h") => void,
) {
  if (type === "connector") return;
  for (const key of ["w", "h"] as const) {
    const n = value[key];
    if (n !== undefined && n <= 0) issue(key);
  }
}

export const createObjectSchema = z
  .object({
    type: objectTypeSchema,
    x: coordinate,
    y: coordinate,
    w: size.optional(),
    h: size.optional(),
    text: text.optional(),
    style: styleSchema.optional(),
    metadata: metadataSchema.optional(),
  })
  .superRefine((value, ctx) =>
    checkSize(value, value.type, (key) =>
      ctx.addIssue({ code: "custom", path: [key], message: "Must be greater than 0" }),
    ),
  );
export type CreateObjectInput = z.infer<typeof createObjectSchema>;

export const patchObjectSchema = z
  .object({
    /** Accepted only when it matches the stored type, so a full object can be sent back. */
    type: objectTypeSchema.optional(),
    x: coordinate.optional(),
    y: coordinate.optional(),
    w: size.optional(),
    h: size.optional(),
    z: z.number().min(-1e9).max(1e9).optional(),
    text: text.optional(),
    style: styleSchema.optional(),
    metadata: metadataSchema.optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: "Send at least one property to update: x, y, w, h, z, text, style or metadata",
  });
export type PatchObjectInput = z.infer<typeof patchObjectSchema>;

/** Returns the first size that is invalid for this type. The type is only known once stored. */
export function invalidSizeKey(patch: PatchObjectInput, type: ObjectType): "w" | "h" | null {
  let found: "w" | "h" | null = null;
  checkSize(patch, type, (key) => (found ??= key));
  return found;
}

export interface BoardComment {
  id: string;
  /** The object it is about, or null for a comment on the board as a whole. */
  objectId: string | null;
  text: string;
  authorId: string;
  authorName: string;
  createdAt: string;
  resolved: boolean;
}

export const createCommentSchema = z.object({
  objectId: objectIdSchema.nullable().default(null),
  text: z.string().trim().min(1).max(2_000),
});
export type CreateCommentInput = z.infer<typeof createCommentSchema>;

/** Who is making a change. Always filled in by a server from a verified token. */
export interface Actor {
  id: string;
  name: string;
}
