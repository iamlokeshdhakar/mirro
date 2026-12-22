import { expect, test } from "@playwright/test";

test("the demo on the start page merges what both sides did offline", async ({ page }) => {
  await page.goto("/");
  const [ana, ben] = [
    page.getByRole("region", { name: "Ana's screen" }),
    page.getByRole("region", { name: "Ben's laptop" }),
  ];
  const left = (screen: typeof ana, text: string) =>
    screen.getByRole("button", { name: text }).evaluate((e) => Number.parseFloat(e.style.left));
  const nudge = async (screen: typeof ana, text: string) => {
    await screen.getByRole("button", { name: text }).focus();
    await page.keyboard.press("ArrowRight");
  };

  await nudge(ana, "Tests are slow");
  expect(await left(ben, "Tests are slow")).toBe(41);

  await page.getByRole("button", { name: "Take Ben offline" }).click();
  await nudge(ana, "Ship on Fridays?");
  await nudge(ben, "Tests are slow");
  await expect(ben.getByText("Offline, changes are kept")).toBeVisible();
  expect(await left(ben, "Ship on Fridays?")).toBe(7);
  expect(await left(ana, "Tests are slow")).toBe(41);

  await page.getByRole("button", { name: "Bring Ben back online" }).click();
  for (const screen of [ana, ben]) {
    expect(await left(screen, "Ship on Fridays?")).toBe(10);
    expect(await left(screen, "Tests are slow")).toBe(44);
  }
});

test("leads to a board without an account", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Get started" }).click();
  await page.getByRole("button", { name: "Continue as a guest" }).click();
  await expect(page).toHaveURL(/\/board\//);
  await expect(page.getByTestId("sync-status")).toHaveText("Synced");
});
