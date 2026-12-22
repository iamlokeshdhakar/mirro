import type { BoardObject, ObjectStyle, ObjectType } from "@mirro/schemas";

export const NOTE_COLORS = [
  { name: "Yellow", value: "#FDE68A" },
  { name: "Orange", value: "#FED7AA" },
  { name: "Pink", value: "#FBCFE8" },
  { name: "Purple", value: "#DDD6FE" },
  { name: "Blue", value: "#BFDBFE" },
  { name: "Teal", value: "#A7F3E4" },
  { name: "Green", value: "#BBF7D0" },
  { name: "Gray", value: "#E5E7EB" },
] as const;

export const FILL_COLORS = [
  { name: "None", value: "transparent" },
  { name: "White", value: "#FFFFFF" },
  ...NOTE_COLORS,
] as const;

export const INK_COLORS = [
  { name: "Ink", value: "#1C2B2D" },
  { name: "Gray", value: "#64748B" },
  { name: "Red", value: "#B42318" },
  { name: "Orange", value: "#B54708" },
  { name: "Green", value: "#067647" },
  { name: "Teal", value: "#0F766E" },
  { name: "Blue", value: "#175CD3" },
  { name: "Purple", value: "#6941C6" },
] as const;

const INK = "#1C2B2D";

/** What an object looks like where its style says nothing. API objects usually have no style. */
const DEFAULTS: Record<ObjectType, Required<ObjectStyle>> = {
  sticky: base({ fill: "#FDE68A", fontSize: 20, strokeWidth: 0 }),
  rect: base({ fill: "#FFFFFF" }),
  ellipse: base({ fill: "#FFFFFF" }),
  text: base({ fontSize: 20, textAlign: "left", strokeWidth: 0 }),
  connector: base({ fontSize: 14 }),
  frame: base({ fill: "#FFFFFF", stroke: "#CBD5D3", strokeWidth: 1, fontSize: 14 }),
};
function base(overrides: ObjectStyle): Required<ObjectStyle> {
  return {
    fill: "transparent",
    stroke: INK,
    strokeWidth: 2,
    strokeStyle: "solid",
    textColor: INK,
    fontSize: 16,
    textAlign: "center",
    bold: false,
    route: "straight",
    arrow: "end",
    labelAt: "middle",
    ...overrides,
  };
}

export const styleOf = (object: Pick<BoardObject, "type" | "style">): Required<ObjectStyle> => ({
  ...DEFAULTS[object.type],
  ...object.style,
});

const PEOPLE = [
  "#0F766E",
  "#B54708",
  "#6941C6",
  "#175CD3",
  "#C11574",
  "#3E7B27",
  "#B42318",
  "#0E7090",
];

/** The same person has the same color on every screen, because it follows from their id. */
export function colorOf(userId: string): string {
  let hash = 0;
  for (const char of userId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PEOPLE[hash % PEOPLE.length]!;
}
