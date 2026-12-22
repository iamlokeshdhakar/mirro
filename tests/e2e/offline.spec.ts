import { expect, test } from "@playwright/test";
import { listObjects, newSession, Person } from "./helpers.ts";

test("two people edit offline, and both sets of changes merge", async ({ browser, page }) => {
  const session = await newSession(page);
  const [a, b] = await Promise.all([
    Person.open(browser, session, "owner"),
    Person.open(browser, session, "editor"),
  ]);
  await a.addNote("Before", 300, 200);
  await expect(b.note("Before")).toBeVisible();

  await a.context.setOffline(true);
  await b.context.setOffline(true);
  await expect(a.page.getByTestId("sync-status")).toHaveText("Offline");
  await a.addNote("A offline", 600, 200);
  await b.addNote("B offline", 600, 450);
  await expect(b.note("A offline")).toHaveCount(0);

  await a.context.setOffline(false);
  await b.context.setOffline(false);
  for (const p of [a, b]) {
    await p.synced();
    for (const text of ["Before", "A offline", "B offline"])
      await expect(p.note(text)).toBeVisible();
  }
  expect((await listObjects(page, session)).map((o) => o.text).sort()).toEqual([
    "A offline",
    "B offline",
    "Before",
  ]);
  await a.close();
  await b.close();
});

test("offline edits survive closing and reopening the page without a connection", async ({
  browser,
  page,
}) => {
  const session = await newSession(page);
  const a = await Person.open(browser, session, "owner");
  await a.addNote("Online", 300, 200);
  await a.synced();
  // The first visit installs the service worker; the second stores the page through it.
  await a.page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await a.page.reload();
  await a.synced();

  await a.context.setOffline(true);
  await a.addNote("Written on a train", 650, 350);
  await a.page.waitForTimeout(300);
  await a.page.reload();
  await expect(a.note("Online")).toBeVisible();
  await expect(a.note("Written on a train")).toBeVisible();
  await expect(a.page.getByTestId("sync-status")).toHaveText("Offline");
  expect((await listObjects(page, session)).map((o) => o.text)).toEqual(["Online"]);

  await a.context.setOffline(false);
  await a.synced();
  await expect.poll(async () => (await listObjects(page, session)).length).toBe(2);
  await a.close();
});
