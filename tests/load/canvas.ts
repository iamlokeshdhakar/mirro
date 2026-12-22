// How smooth is the canvas with many objects?  node tests/load/canvas.ts [address] [objects]
// Opens a board in Chromium, moves the view and a note, and counts the frames that were drawn.
import { chromium } from "@playwright/test";

const site = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const count = Number(process.argv[3] ?? 1000);
const executablePath = process.env["CHROMIUM_PATH"];

const browser = await chromium.launch(
  executablePath
    ? { executablePath, args: ["--no-sandbox", "--no-zygote", "--in-process-gpu"] }
    : {},
);
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, baseURL: site });
const session: any = await (await page.request.post("/api/eval/session")).json();
const headers = { authorization: `Bearer ${session.owner_token}` };
for (let i = 0; i < count; i += 100) {
  await Promise.all(
    Array.from({ length: Math.min(100, count - i) }, (_, k) => {
      const n = i + k;
      const type = ["sticky", "rect", "ellipse"][n % 3]!;
      const data = {
        type,
        x: (n % 40) * 220,
        y: Math.floor(n / 40) * 220,
        w: 200,
        h: 200,
        text: `Object ${n}`,
      };
      return page.request.post(`/api/boards/${session.board_id}/objects`, { headers, data });
    }),
  );
}

const opened = performance.now();
await page.goto(`/board/${session.board_id}#token=${session.owner_token}`);
await page.locator("[data-object-id]").first().waitFor();
console.log(
  `board with ${count} objects is visible after ${Math.round(performance.now() - opened)} ms`,
);
const drawn = () => page.locator("[data-object-id]").count();

/** Where the objects on screen are, to be sure that an action did something. */
const position = async () =>
  JSON.stringify(
    await page.locator("[data-object-id]").evaluateAll((all) =>
      all.map((o: any) => {
        const { x, y } = o.getBoundingClientRect();
        return [x, y];
      }),
    ),
  );

/** Runs an action and reports the time between frames while it lasts. */
async function frames(name: string, action: () => Promise<void>) {
  await page.evaluate(() => {
    const w = globalThis as any;
    w.gaps = [];
    let last = performance.now();
    w.counting = true;
    const tick = (now: number) => {
      w.gaps.push(now - last);
      last = now;
      if (w.counting) w.requestAnimationFrame(tick);
    };
    w.requestAnimationFrame(tick);
  });
  const before = await position();
  await action();
  if ((await position()) === before) throw new Error(`${name}: nothing moved`);
  const gaps: number[] = await page.evaluate(() => {
    const w = globalThis as any;
    w.counting = false;
    return w.gaps.slice(1);
  });
  gaps.sort((a, b) => a - b);
  const average = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  console.log(
    `${name}: ${Math.round(1000 / average)} frames a second, 95% of frames under ${Math.round(gaps[Math.floor(gaps.length * 0.95)]!)} ms, ${await drawn()} objects drawn`,
  );
}

await page.mouse.move(700, 450);
await page.keyboard.down("Control");
for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -120);
await page.keyboard.up("Control");
await page.waitForTimeout(300);
await frames("moving the view, zoomed in", async () => {
  for (let i = 0; i < 90; i++) await page.mouse.wheel(20, 12);
});
await page.getByRole("button", { name: /fit/i }).first().click();
await page.mouse.move(700, 450);
await page.waitForTimeout(400);
await frames("moving the view, whole board in sight", async () => {
  for (let i = 0; i < 90; i++) await page.mouse.wheel(i % 30 < 20 ? 8 : -8, 0);
});
/** Grabs the object in the middle of the screen and moves it around. */
async function drag() {
  const { x, y } = await page.locator("[data-object-id]").evaluateAll((all) => {
    const middles = all.map((o: any) => {
      const box = o.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    const distance = (p: { x: number; y: number }) => Math.hypot(p.x - 700, p.y - 450);
    return middles.reduce((a, b) => (distance(a) < distance(b) ? a : b));
  });
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 0; i < 60; i++) await page.mouse.move(x + i * 3, y + i);
  await page.mouse.up();
}
await frames("dragging one object, whole board in sight", drag);
await page.keyboard.press("Control+a");
await frames(`dragging all ${count} objects at once`, drag);
await browser.close();
