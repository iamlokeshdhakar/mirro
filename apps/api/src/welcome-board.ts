import type { Actor, CreateObjectInput } from "@mirro/schemas";
import type { AppContext } from "./context.ts";

const YELLOW = "#FDE68A";
const PINK = "#FBCFE8";
const BLUE = "#BFDBFE";
const GREEN = "#BBF7D0";

const note = (x: number, y: number, text: string, fill: string): CreateObjectInput => ({
  type: "sticky",
  x,
  y,
  w: 180,
  h: 150,
  text,
  style: { fill },
});

/** A sprint retrospective to try things on. Made through the same service as any API call. */
const CONTENT: CreateObjectInput[] = [
  {
    type: "text",
    x: 0,
    y: -130,
    w: 700,
    h: 50,
    text: "Sprint 24 retrospective",
    style: { fontSize: 32, bold: true },
  },
  {
    type: "text",
    x: 0,
    y: -75,
    w: 760,
    h: 30,
    text: "Move things around, then open the AI panel to group these notes.",
    style: { fontSize: 16, textColor: "#64748B" },
  },
  { type: "frame", x: 0, y: 0, w: 640, h: 420, text: "What went well" },
  { type: "frame", x: 700, y: 0, w: 640, h: 420, text: "What slowed us down" },
  note(30, 50, "Pairing on the checkout bug saved us days", GREEN),
  note(230, 50, "Design reviews happened before the build", GREEN),
  note(430, 50, "New dashboard makes releases calm", GREEN),
  note(30, 230, "Support answered customers within the hour", YELLOW),
  note(730, 50, "Test suite takes 25 minutes to run", PINK),
  note(930, 50, "Flaky checkout tests block the release", PINK),
  note(1130, 50, "Nobody knew who owned the API change", BLUE),
  note(730, 230, "Priya will split the slow tests by Friday", YELLOW),
  note(930, 230, "Should we move stand-up to the afternoon?", BLUE),
  note(1130, 230, "We heard about the outage from a customer", BLUE),
];

export async function addWelcomeBoard(ctx: AppContext, workspaceId: string, owner: Actor) {
  const board = await ctx.db.board.create({
    data: { workspaceId, title: "Welcome to Mirro", createdById: owner.id },
  });
  await Promise.all(CONTENT.map((input) => ctx.realtime.createObject(board.id, input, owner)));
  return board.id;
}
