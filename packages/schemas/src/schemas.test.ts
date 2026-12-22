import { describe, expect, it } from "vitest";
import { can, createObjectSchema, patchObjectSchema, ROLES } from "./index.ts";

describe("permissions", () => {
  it("gives each role exactly what the brief describes", () => {
    const table = Object.fromEntries(
      ROLES.map((role) => [
        role,
        (["read", "comment", "edit", "use-ai", "manage"] as const).filter((a) =>
          can(role, `board:${a}`),
        ),
      ]),
    );
    expect(table).toEqual({
      owner: ["read", "comment", "edit", "use-ai", "manage"],
      editor: ["read", "comment", "edit", "use-ai"],
      commenter: ["read", "comment"],
      viewer: ["read"],
    });
  });
});

describe("object validation", () => {
  const valid = { type: "sticky", x: 1, y: 2, w: 3, h: 4, text: "hi" };
  it("accepts the documented request and ignores unknown fields", () => {
    expect(createObjectSchema.parse({ ...valid, extra: true })).toEqual(valid);
  });
  it.each([
    [{ ...valid, type: "star" }],
    [{ ...valid, x: Infinity }],
    [{ ...valid, x: null }],
    [{ ...valid, h: 0 }],
    [{ ...valid, style: { fill: "red;background:url(x)" } }],
    [{ ...valid, metadata: { sourceId: "../x" } }],
  ])("rejects %j", (input) => {
    expect(createObjectSchema.safeParse(input).success).toBe(false);
  });
  it("lets only connectors point backwards", () => {
    expect(
      createObjectSchema.safeParse({ ...valid, type: "connector", w: -50, h: 0 }).success,
    ).toBe(true);
    expect(createObjectSchema.safeParse({ ...valid, w: -50 }).success).toBe(false);
  });
  it("needs at least one field in an update", () => {
    expect(patchObjectSchema.safeParse({}).success).toBe(false);
    expect(patchObjectSchema.safeParse({ unknown: 1 }).success).toBe(false);
    expect(patchObjectSchema.safeParse({ x: 0 }).success).toBe(true);
  });
});
