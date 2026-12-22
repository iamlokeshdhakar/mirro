import { expect, test } from "@playwright/test";
import { center, createObject, listObjects, newSession, Person } from "./helpers.ts";

test("an object made through the API appears in two open browsers, and changes live", async ({
  browser,
  page,
}) => {
  const session = await newSession(page);
  const [a, b] = await Promise.all([
    Person.open(browser, session, "owner"),
    Person.open(browser, session, "viewer"),
  ]);
  const id = await createObject(page, session, {
    type: "sticky",
    x: 100,
    y: 100,
    w: 200,
    h: 150,
    text: "From the API",
  });
  await expect(a.note("From the API")).toBeVisible();
  await expect(b.note("From the API")).toBeVisible();
  await page.request.patch(`/api/boards/${session.boardId}/objects/${id}`, {
    headers: { authorization: `Bearer ${session.tokens.owner}` },
    data: { text: "Changed by PATCH", x: 160 },
  });
  await expect(a.note("Changed by PATCH")).toBeVisible();
  await expect(b.note("Changed by PATCH")).toBeVisible();
  await a.close();
  await b.close();
});

test("shows all six object types made through the API without styles", async ({
  browser,
  page,
}) => {
  const session = await newSession(page);
  const types = ["sticky", "rect", "ellipse", "text", "connector", "frame"];
  for (const [i, type] of types.entries()) {
    await createObject(page, session, {
      type,
      x: (i % 3) * 260,
      y: Math.floor(i / 3) * 220,
      w: 200,
      h: 150,
      text: `A ${type}`,
    });
  }
  const a = await Person.open(browser, session, "viewer");
  for (const type of types) await expect(a.objects(type)).toHaveCount(1);
  for (const type of types) await expect(a.page.getByText(`A ${type}`)).toBeVisible();
  await a.close();
});

test("what is drawn in a browser is returned by the API and seen by others", async ({
  browser,
  page,
}) => {
  const session = await newSession(page);
  const [a, b] = await Promise.all([
    Person.open(browser, session, "editor"),
    Person.open(browser, session, "owner"),
  ]);
  await a.addNote("Drawn here", 400, 300);
  await expect(b.note("Drawn here")).toBeVisible();
  await expect
    .poll(() => listObjects(page, session))
    .toMatchObject([{ type: "sticky", text: "Drawn here" }]);

  const [before] = await listObjects(page, session);
  const from = await center(a, "Drawn here");
  await a.drag(from, { x: from.x + 200, y: from.y + 60 });
  await expect
    .poll(async () =>
      (await listObjects(page, session)).map((o) => [o.x - before!.x, o.y - before!.y]),
    )
    .toEqual([[200, 60]]);
  await a.page.keyboard.press("Delete");
  await expect(b.objects()).toHaveCount(0);
  await expect.poll(() => listObjects(page, session)).toEqual([]);
  await a.close();
  await b.close();
});

test("two people typing in the same note keep each other's words", async ({ browser, page }) => {
  const session = await newSession(page);
  await createObject(page, session, { type: "sticky", x: 0, y: 0, w: 300, h: 200, text: "middle" });
  const [a, b] = await Promise.all([
    Person.open(browser, session, "owner"),
    Person.open(browser, session, "editor"),
  ]);
  for (const p of [a, b]) await p.objects("sticky").dblclick();
  await a.page.keyboard.press("Home");
  await b.page.keyboard.press("End");
  await Promise.all([
    a.page.keyboard.type("start ", { delay: 40 }),
    b.page.keyboard.type(" and the end", { delay: 25 }),
  ]);
  await expect
    .poll(async () => (await listObjects(page, session))[0]!.text)
    .toBe("start middle and the end");
  for (const p of [a, b])
    await expect(p.page.locator("[data-editor]")).toHaveValue("start middle and the end");
  await a.close();
  await b.close();
});

test("shows who is here, their cursor and selection, and removes them when they leave", async ({
  browser,
  page,
}) => {
  const session = await newSession(page);
  const [a, b] = await Promise.all([
    Person.open(browser, session, "owner"),
    Person.open(browser, session, "editor"),
  ]);
  await b.addNote("Selected by the editor", 500, 300);
  await b.page.mouse.move(700, 500);
  await expect(a.page.getByTestId("avatars").getByRole("button")).toHaveCount(1);
  await expect(a.page.getByTestId("remote-cursor")).toHaveText("Eval Editor");
  await expect(a.page.getByText("Eval Editor")).toHaveCount(2); // the cursor and the selection
  await b.close();
  await expect(a.page.getByTestId("remote-cursor")).toHaveCount(0);
  await expect(a.page.getByTestId("avatars").getByRole("button")).toHaveCount(0);
  await a.close();
});

test("fifty objects created at once all reach every browser", async ({ browser, page }) => {
  const session = await newSession(page);
  const [a, b] = await Promise.all([
    Person.open(browser, session, "owner"),
    Person.open(browser, session, "editor"),
  ]);
  await Promise.all(
    Array.from({ length: 50 }, (_, i) =>
      createObject(
        page,
        session,
        {
          type: "sticky",
          x: (i % 10) * 90,
          y: Math.floor(i / 10) * 90,
          w: 80,
          h: 80,
          text: `n${i}`,
        },
        i % 2 ? "owner" : "editor",
      ),
    ),
  );
  for (const p of [a, b]) {
    await p.page.keyboard.press("Shift+Digit1");
    await expect(p.objects()).toHaveCount(50);
  }
  await a.close();
  await b.close();
});

test("a viewer can look but not change, and a commenter can comment", async ({ browser, page }) => {
  const session = await newSession(page);
  await createObject(page, session, {
    type: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 150,
    text: "Read only",
  });
  const [viewer, commenter] = await Promise.all([
    Person.open(browser, session, "viewer"),
    Person.open(browser, session, "commenter"),
  ]);
  await expect(viewer.page.getByRole("button", { name: "Sticky note" })).toHaveCount(0);
  await viewer.note("Read only").click();
  await viewer.page.keyboard.press("Delete");
  const from = await center(viewer, "Read only");
  await viewer.drag(from, { x: from.x + 150, y: from.y });
  await commenter.page.getByRole("button", { name: "Comments" }).click();
  await commenter.page.getByRole("textbox", { name: "Comment" }).fill("Good point");
  await commenter.page.getByRole("button", { name: "Comment", exact: true }).click();
  await viewer.page.getByRole("button", { name: "Comments" }).click();
  await expect(viewer.page.getByText("Good point")).toBeVisible();
  expect(await listObjects(page, session)).toMatchObject([{ x: 0, y: 0, text: "Read only" }]);
  await viewer.close();
  await commenter.close();
});

test("a wrong token opens nothing", async ({ page }) => {
  const session = await newSession(page);
  await page.goto(`/board/${session.boardId}#token=wrong`);
  await expect(page.getByText("Sign in to open this board")).toBeVisible();
  await page.getByLabel("Open with an access token").fill(session.tokens.viewer);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByTestId("sync-status")).toHaveText("Synced");
  expect(page.url()).not.toContain("token");
});
