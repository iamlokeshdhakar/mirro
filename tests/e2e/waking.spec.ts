import { expect, test, type Page } from "@playwright/test";
import { newSession } from "./helpers.ts";

// On a free plan the server sleeps when nobody uses it. The answers below are what hosts send
// in the meantime. They stand in for the host, the rest is real.
test.use({ serviceWorkers: "block" }); // or its requests would pass the stand-in by

/** For a while, the API is answered by the host in front of it. */
async function asleep(page: Page, answer: { status: number; body: string }) {
  let awake = false;
  await page.route("**/api/**", (route) =>
    awake ? route.fallback() : route.fulfill({ ...answer, contentType: "text/html" }),
  );
  return () => void (awake = true);
}
const NOTICE = "Waking up the server";

for (const [host, answer] of Object.entries({
  "a loading page": { status: 200, body: "<h1>Service waking up</h1>" },
  "an error page": { status: 503, body: "<h1>Service unavailable</h1>" },
})) {
  test(`waits for a sleeping server that shows ${host}, then goes on by itself`, async ({
    page,
  }) => {
    await page.goto("/login");
    const wake = await asleep(page, answer);
    await page.getByRole("button", { name: /guest/i }).click();
    await expect(page.getByText(NOTICE)).toBeVisible();
    wake();
    await expect(page).toHaveURL(/\/board\//); // the sample board that a guest gets
    await expect(page.getByTestId("sync-status")).toHaveText("Synced");
    await expect(page.getByText(NOTICE)).toBeHidden();
  });
}

test("opens a board you had open before without waiting for the server", async ({ page }) => {
  const { boardId, tokens } = await newSession(page);
  await page.goto(`/board/${boardId}#token=${tokens.owner}`);
  await expect(page.getByTestId("sync-status")).toHaveText("Synced");
  await asleep(page, { status: 503, body: "" });
  await page.reload();
  await expect(page.getByRole("toolbar", { name: "Tools" })).toBeVisible({ timeout: 8_000 });
});
