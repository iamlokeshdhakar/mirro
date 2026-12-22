import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createObject, newSession, Person } from "./helpers.ts";

/** Automatic rules of WCAG 2.1 A and AA. They find missing names and weak contrast, not everything. */
async function check(page: Page) {
  // Colors are measured as they are at that moment, so nothing may be fading in.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`)).toEqual([]);
}

for (const path of ["/", "/login"]) {
  test(`${path} passes the accessibility rules`, async ({ page }) => {
    await page.goto(path);
    await check(page);
  });
}

test("the dashboard passes the accessibility rules", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue as a guest" }).click();
  await expect(page).toHaveURL(/\/board\//);
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: /Welcome to Mirro/ })).toBeVisible();
  await check(page);
});

test("a board and its panels pass the accessibility rules", async ({ page, browser }) => {
  const session = await newSession(page);
  await createObject(page, session, { type: "sticky", x: 0, y: 0, text: "Hello" });
  const owner = await Person.open(browser, session, "owner");
  await check(owner.page);
  await owner.note("Hello").click();
  await check(owner.page);
  for (const name of ["AI facilitator", "Comments"]) {
    await owner.page.getByRole("button", { name }).click();
    await expect(owner.page.getByRole("complementary")).toBeVisible();
    await check(owner.page);
  }
  await owner.page.getByRole("button", { name: "Share" }).click();
  await expect(owner.page.getByRole("dialog")).toBeVisible();
  await check(owner.page);
  await owner.close();
});
