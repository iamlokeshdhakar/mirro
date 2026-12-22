import { expect, test } from "@playwright/test";

test("registers, creates a board, shares it by link and manages it", async ({ page, browser }) => {
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  await page.goto("/");
  await page.getByRole("link", { name: "Get started" }).first().click();
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Name").fill("Meera");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a long password");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByText("No boards yet")).toBeVisible();
  await page.getByRole("button", { name: "Create your first board" }).click();
  await expect(page.getByTestId("sync-status")).toHaveText("Synced");
  await page.getByLabel("Board title").fill("Launch plan");
  await page.keyboard.press("Enter");
  await page.getByTestId("canvas").dblclick({ position: { x: 500, y: 300 } });
  await page.keyboard.type("Hello team");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("button", { name: "Create link" }).click();
  const link = await page.getByRole("textbox", { name: "Share link" }).inputValue();
  const guest = await (await browser.newContext()).newPage();
  await guest.goto(link);
  await guest.getByRole("button", { name: "Continue as a guest" }).click();
  await expect(guest.getByText("Hello team")).toBeVisible();
  await guest.context().close();

  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Launch plan" })).toBeVisible({ timeout: 15_000 });
  await page.getByLabel("Search boards").fill("nothing like it");
  await expect(page.getByText('No board is called "nothing like it"')).toBeVisible();
  await page.getByLabel("Search boards").fill("launch");
  await page.getByRole("button", { name: "Options for Launch plan" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete board" }).click();
  await expect(page.getByRole("link", { name: "Launch plan" })).toHaveCount(0);

  await page.getByRole("button", { name: /your account/i }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL("/");
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
});

test("a guest gets a board with content in one click", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue as a guest" }).click();
  await expect(page.getByText("Sprint 24 retrospective")).toBeVisible();
  await expect(page.locator("[data-type=sticky]")).toHaveCount(10);
});
