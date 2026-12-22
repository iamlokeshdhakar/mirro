import { z } from "zod";

const KEPT = new Set([
  "type",
  "properties",
  "required",
  "items",
  "enum",
  "const",
  "anyOf",
  "description",
]);

/**
 * JSON Schema for a request. Providers accept only part of JSON Schema: limits such as maxLength
 * are refused by some. So the model gets the shape alone, and the limits are checked by Zod
 * when the answer is back.
 */
export function wireSchema(schema: z.ZodType): Record<string, unknown> {
  return strip(z.toJSONSchema(schema)) as Record<string, unknown>;
}

function strip(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strip);
  if (typeof node !== "object" || node === null) return node;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (!KEPT.has(key)) continue;
    // The keys below "properties" are field names, which must not be filtered.
    result[key] =
      key === "properties"
        ? Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, strip(v)]))
        : strip(value);
  }
  // "Text or null" as a list of types: not every provider understands anyOf.
  const options = result["anyOf"] as { type?: string }[] | undefined;
  if (options?.length === 2 && options[1]?.type === "null" && options[0]?.type !== "object") {
    return { ...options[0], type: [options[0]?.type, "null"] };
  }
  if (result["type"] === "object") {
    // Both providers insist on these two for strict output.
    result["additionalProperties"] = false;
    result["required"] = Object.keys(result["properties"] ?? {});
  }
  return result;
}
