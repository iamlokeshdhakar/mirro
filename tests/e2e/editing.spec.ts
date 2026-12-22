import { expect, test } from "@playwright/test";
import { center, createObject, listObjects, newSession, Person } from "./helpers.ts";

test("draws every kind of object with its tool", async ({ browser, page }) => {
  const session = await newSession(page);
  const a = await Person.open(browser, session, "owner");
  const shapes = [
    ["Frame", 150],
    ["Rectangle", 200],
    ["Ellipse", 600],
  ] as const;
  for (const [name, x] of shapes) {
    await a.tool(name);
    const box = (await a.canvas().boundingBox())!;
    await a.drag({ x: box.x + x, y: box.y + 200 }, { x: box.x + x + 160, y: box.y + 300 });
    await a.page.keyboard.press("Escape");
  }
  await a.tool("Text");
  await a.canvas().click({ position: { x: 200, y: 500 } });
  await a.page.keyboard.type("Free text");
  await a.page.keyboard.press("Escape");
  await a.addNote("Note", 900, 500);

  await a.tool("Connector");
  const rect = (await a.objects("rect").boundingBox())!;
  const ellipse = (await a.objects("ellipse").boundingBox())!;
  await a.drag(
    { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
    { x: ellipse.x + ellipse.width / 2, y: ellipse.y + ellipse.height / 2 },
  );
  await a.synced();
  const objects = await listObjects(page, session);
  expect(objects.map((o) => o.type).sort()).toEqual([
    "connector",
    "ellipse",
    "frame",
    "rect",
    "sticky",
    "text",
  ]);

  // The connector follows when the ellipse moves.
  const connector = () =>
    listObjects(page, session).then((all) => all.find((o) => o.type === "connector")!);
  const before = await connector();
  expect(before.metadata.sourceId).toBe(objects.find((o) => o.type === "rect")!.id);
  const c = { x: ellipse.x + ellipse.width / 2, y: ellipse.y + ellipse.height / 2 };
  await a.drag(c, { x: c.x + 100, y: c.y + 150 });
  await expect.poll(async () => (await connector()).h).toBeGreaterThan(before.h + 50);
  await a.close();
});

for (const [device, viewport] of Object.entries({
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
})) {
  test(`shows every note color side by side on a ${device}`, async ({ browser, page }) => {
    const a = await Person.open(browser, await newSession(page), "owner");
    await a.page.setViewportSize(viewport);
    await a.tool("Sticky note");
    const colors = a.page.getByRole("group", { name: "Note color" }).getByRole("button");
    const boxes = await Promise.all(
      (await colors.all()).map(async (c) => (await c.boundingBox())!),
    );
    expect(boxes.length).toBeGreaterThan(5);
    boxes.forEach((one, i) => {
      expect(one.x).toBeGreaterThanOrEqual(0);
      expect(one.x + one.width).toBeLessThanOrEqual(viewport.width);
      for (const other of boxes.slice(i + 1)) {
        const apart =
          Math.abs(one.x - other.x) >= one.width || Math.abs(one.y - other.y) >= one.height;
        expect(apart).toBe(true);
      }
    });
    await colors.last().click(); // also proves that nothing covers it
    await expect(colors.last()).toHaveAttribute("aria-pressed", "true");
    await a.close();
  });
}

test("puts the selection's bar away while a drawing tool is in hand", async ({ browser, page }) => {
  const session = await newSession(page);
  await createObject(page, session, { type: "text", x: 0, y: 0, w: 200, h: 40, text: "Words" });
  const a = await Person.open(browser, session, "owner");
  const bar = a.page.getByRole("toolbar", { name: "Selection" });
  await a.objects("text").click();
  await expect(bar).toBeVisible();
  await expect(bar.locator(":scope > :first-child")).toHaveRole("button"); // not a stray line
  await a.tool("Rectangle");
  await expect(bar).toBeHidden();
  await a.tool("Select");
  await expect(bar).toBeVisible();
  await a.close();
});

test("selects, resizes, restyles, duplicates and undoes", async ({ browser, page }) => {
  const session = await newSession(page);
  await createObject(page, session, { type: "rect", x: 0, y: 0, w: 200, h: 100, text: "Box" });
  const a = await Person.open(browser, session, "owner");
  const only = async () => (await listObjects(page, session))[0]!;

  await a.objects("rect").click();
  const handle = (await a.page.locator("[data-handle=se]").boundingBox())!;
  const at = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await a.drag(at, { x: at.x + 100, y: at.y + 50 });
  await expect.poll(async () => [(await only()).w, (await only()).h]).toEqual([300, 150]);

  await a.page.getByRole("button", { name: "Fill" }).click();
  await a.page.getByRole("button", { name: "Pink", exact: true }).click();
  await a.page.keyboard.press("Escape");
  await expect.poll(async () => (await only()).style.fill).toBe("#FBCFE8");

  await a.objects("rect").click();
  await a.page.keyboard.press("Control+d");
  await expect(a.objects("rect")).toHaveCount(2);
  for (let i = 0; i < 3; i++) await a.page.keyboard.press("Control+z");
  await expect(a.objects("rect")).toHaveCount(1);
  await expect
    .poll(async () => [(await only()).w, (await only()).style.fill])
    .toEqual([200, undefined]);
  await a.page.keyboard.press("Control+Shift+z");
  await expect.poll(async () => (await only()).w).toBe(300);
  await a.close();
});

test("undo leaves other people's work alone", async ({ browser, page }) => {
  const session = await newSession(page);
  const [a, b] = await Promise.all([
    Person.open(browser, session, "owner"),
    Person.open(browser, session, "editor"),
  ]);
  await a.addNote("Mine", 300, 200);
  await b.addNote("Theirs", 700, 400);
  await expect(a.note("Theirs")).toBeVisible();
  for (let i = 0; i < 4; i++) await a.page.keyboard.press("Control+z");
  await expect(a.note("Mine")).toHaveCount(0);
  await expect(a.note("Theirs")).toBeVisible();
  await a.close();
  await b.close();
});

test("a frame takes its contents along, and several objects can be selected at once", async ({
  browser,
  page,
}) => {
  const session = await newSession(page);
  await createObject(page, session, { type: "frame", x: 0, y: 0, w: 500, h: 300, text: "Group" });
  await createObject(page, session, { type: "sticky", x: 50, y: 50, w: 100, h: 100, text: "In" });
  await createObject(page, session, { type: "sticky", x: 700, y: 50, w: 100, h: 100, text: "Out" });
  const a = await Person.open(browser, session, "owner");
  const frame = (await a.objects("frame").boundingBox())!;
  const scale = frame.width / 500;
  const from = { x: frame.x + 400 * scale, y: frame.y + 250 * scale };
  await a.drag(from, { x: from.x, y: from.y + 100 * scale });
  const position = async (text: string) =>
    (await listObjects(page, session)).find((o) => o.text === text)!.y;
  await expect.poll(() => position("In")).toBeGreaterThan(140);
  expect(await position("Out")).toBe(50);

  await a.page.keyboard.press("Escape");
  await a.page.keyboard.press("Control+a");
  await a.page.keyboard.press("Delete");
  await expect(a.objects()).toHaveCount(0);
  await a.close();
});

test("zooms around the pointer and pans", async ({ browser, page }) => {
  const session = await newSession(page);
  await createObject(page, session, { type: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Anchor" });
  const a = await Person.open(browser, session, "viewer");
  await expect(a.page.getByTestId("zoom")).toHaveText("100%");
  const before = await center(a, "Anchor");
  await a.page.mouse.move(before.x, before.y);
  await a.page.keyboard.down("Control");
  for (let i = 0; i < 3; i++) await a.page.mouse.wheel(0, -100);
  await a.page.keyboard.up("Control");
  await expect(a.page.getByTestId("zoom")).not.toHaveText("100%");
  const after = await center(a, "Anchor");
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  await a.page.mouse.wheel(0, 200);
  await expect.poll(async () => Math.round((await center(a, "Anchor")).y - after.y)).toBe(-200);
  await a.close();
});
