import { expect, test } from "@playwright/test";
import { createObject, listObjects, newSession } from "./helpers.ts";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("a phone can look around, zoom with two fingers, and edit", async ({ page }) => {
  const session = await newSession(page);
  const id = await createObject(page, session, { type: "sticky", x: 0, y: 0, text: "Hello" });
  await page.goto(`/board/${session.boardId}#token=${session.tokens.owner}`);
  await expect(page.getByTestId("sync-status")).toHaveText("Synced");
  const note = page.locator(`[data-object-id="${id}"]`);
  const box = async () => (await note.boundingBox())!;

  // Playwright only taps. Real finger movements go through the browser's debugging protocol.
  const browser = await page.context().newCDPSession(page);
  type Point = { x: number; y: number };
  const touch = async (from: Point[], to: Point[]) => {
    const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: Point[]) =>
      browser.send("Input.dispatchTouchEvent", { type, touchPoints });
    await send("touchStart", from);
    for (let step = 1; step <= 5; step++) {
      const at = (a: number, b: number) => a + ((b - a) * step) / 5;
      await send(
        "touchMove",
        from.map((p, i) => ({ x: at(p.x, to[i]!.x), y: at(p.y, to[i]!.y) })),
      );
    }
    await send("touchEnd", []);
  };

  const start = await box();
  await touch([{ x: 60, y: 650 }], [{ x: 110, y: 600 }]);
  await expect.poll(async () => Math.round((await box()).x - start.x)).toBe(50);
  expect((await box()).width).toBeCloseTo(start.width, 0);

  // Two fingers move apart to twice the distance.
  await touch(
    [
      { x: 150, y: 620 },
      { x: 250, y: 620 },
    ],
    [
      { x: 100, y: 620 },
      { x: 300, y: 620 },
    ],
  );
  await expect.poll(async () => (await box()).width / start.width).toBeGreaterThan(1.8);
  expect((await listObjects(page, session))[0]).toMatchObject({ x: 0, y: 0 }); // only the view moved

  await page.getByRole("button", { name: "Fit" }).first().tap();
  const before = await box();
  const middle = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await touch([middle], [{ x: middle.x, y: middle.y - 80 }]);
  await expect.poll(async () => (await listObjects(page, session))[0]!.y).toBeLessThan(0);

  // Nothing hangs over the edge of the screen.
  expect(
    await page.evaluate("document.documentElement.scrollWidth - innerWidth"),
  ).toBeLessThanOrEqual(0);
});
