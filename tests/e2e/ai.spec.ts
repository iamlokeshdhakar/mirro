import { expect, test } from "@playwright/test";
import { FakeModel, type Reply, type SeenRequest } from "../doubles/fake-model.ts";
import { createObject, listObjects, newSession, Person } from "./helpers.ts";

// The model is a TEST DOUBLE that this file starts. The worker has to be started with
//   AI_PROVIDER=openai AI_API_KEY=test AI_MODEL=test AI_BASE_URL=http://127.0.0.1:<port>/v1
// Without FAKE_MODEL_PORT, as against a deployment, these tests are skipped.
const port = Number(process.env["FAKE_MODEL_PORT"] ?? 0);
test.skip(!port, "needs FAKE_MODEL_PORT");
test.describe.configure({ mode: "serial" });

const NOTES = [
  "CI takes an hour",
  "We decided to release weekly",
  "Tests are flaky",
  "Sam sets up the release calendar",
];

function answer({ content, body }: SeenRequest): Reply {
  const id = (text: string) => content.notes.find((n: any) => n.text === text).id as string;
  switch (body.response_format.json_schema.name) {
    case "cluster": {
      const group = (title: string, color: string, ...texts: string[]) => ({
        title,
        summary: `About ${title.toLowerCase()}.`,
        objectIds: texts.map(id),
        suggestedColor: color,
      });
      return {
        answer: {
          clusters: [
            group("Slow checks", "#BFDBFE", NOTES[0]!, NOTES[2]!),
            group("Release rhythm", "#BBF7D0", NOTES[1]!, NOTES[3]!),
          ],
          unassignedObjectIds: [],
        },
      };
    }
    case "diagram": {
      const node = (name: string) => ({
        id: name,
        type: "rect",
        label: name,
        x: 0,
        y: 0,
        w: 180,
        h: 90,
      });
      return {
        answer: {
          nodes: [node("Web app"), node("API")],
          edges: [{ id: "e", source: "Web app", target: "API", label: "HTTP" }],
        },
      };
    }
    default:
      return {
        answer: {
          summary: "The team wants to release every week.",
          themes: [
            {
              title: "Slow checks",
              description: "CI holds the team up.",
              sourceIds: [id(NOTES[0]!)],
            },
          ],
          observations: [],
          decisions: [{ text: "Release weekly", sourceIds: [id(NOTES[1]!)] }],
          actionItems: [
            {
              task: "Set up the release calendar",
              owner: "Sam",
              priority: "high",
              origin: "board",
              sourceIds: [id(NOTES[3]!)],
            },
            {
              task: "Measure the slowest tests",
              owner: null,
              priority: "medium",
              origin: "suggested",
              sourceIds: [id(NOTES[2]!)],
            },
          ],
          openQuestions: [],
          blockers: [],
        },
      };
  }
}

const model = new FakeModel(answer);
test.beforeAll(async () => void (await model.start(port)));
test.afterAll(() => model.stop());

test("groups notes after a check, for everyone, and undo brings them back", async ({
  page,
  browser,
}) => {
  const session = await newSession(page);
  for (const [i, text] of NOTES.entries()) {
    await createObject(page, session, { type: "sticky", x: i * 230, y: 0, text });
  }
  const before = await listObjects(page, session);
  const editor = await Person.open(browser, session, "editor");
  const viewer = await Person.open(browser, session, "viewer");

  await editor.page.getByRole("button", { name: "AI facilitator" }).click();
  await editor.page.getByRole("button", { name: "Group notes" }).click();
  await expect(editor.page.getByRole("button", { name: /Slow checks/ })).toBeVisible();
  // A proposal so far: the board is as it was.
  expect(await listObjects(page, session)).toEqual(before);

  await editor.page.getByRole("button", { name: "Apply to the board" }).click();
  await expect(viewer.objects("frame")).toHaveCount(2);
  await editor.synced();
  const after = await listObjects(page, session);
  expect(
    after
      .filter((o) => o.type === "sticky")
      .map((o) => o.text)
      .sort(),
  ).toEqual([...NOTES].sort());
  expect(after.find((o) => o.text === NOTES[0])!.style.fill?.toLowerCase()).toBe("#bfdbfe");

  await editor.page.getByRole("button", { name: "Undo" }).click();
  await expect(viewer.objects("frame")).toHaveCount(0);
  await editor.close();
  await viewer.close();
});

test("draws a diagram from words, out of ordinary objects", async ({ page, browser }) => {
  const session = await newSession(page);
  const owner = await Person.open(browser, session, "owner");
  await owner.page.getByRole("button", { name: "AI facilitator" }).click();
  await owner.page.getByLabel("What should the diagram show?").fill("A web app that calls an API");
  await owner.page.getByRole("button", { name: "Draw diagram" }).click();
  await expect(owner.page.getByRole("img", { name: "Preview: Web app, API" })).toBeVisible();
  await owner.page.getByRole("button", { name: "Add to the board" }).click();
  await expect(owner.objects("rect")).toHaveCount(2);
  await owner.synced();

  const objects = await listObjects(page, session);
  const byText = (text: string) => objects.find((o) => o.text === text)!;
  expect(byText("HTTP")).toMatchObject({
    type: "connector",
    metadata: { sourceId: byText("Web app").id, targetId: byText("API").id },
  });
  await owner.close();
});

test("sums up a board and tells decisions from suggestions", async ({ page, browser }) => {
  const session = await newSession(page);
  for (const [i, text] of NOTES.entries()) {
    await createObject(page, session, { type: "sticky", x: i * 230, y: 0, text });
  }
  const editor = await Person.open(browser, session, "editor");
  await editor.page.getByRole("button", { name: "AI facilitator" }).click();
  await editor.page.getByRole("button", { name: "Summarize" }).click();
  const panel = editor.page.getByRole("complementary");
  await expect(panel.getByText("The team wants to release every week.")).toBeVisible();
  await expect(panel.getByText("Release weekly", { exact: true })).toBeVisible();
  await expect(panel.getByText("high priority · Sam")).toBeVisible();
  await expect(panel.getByText("AI suggestion")).toHaveCount(1);

  const [download] = await Promise.all([
    editor.page.waitForEvent("download"),
    panel.getByRole("button", { name: "Download" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/-summary\.md$/);
  await editor.close();
});

test("shows why a request failed", async ({ page, browser }) => {
  const session = await newSession(page);
  const owner = await Person.open(browser, session, "owner");
  model.reply = () => ({ status: 401 });
  await owner.page.getByRole("button", { name: "AI facilitator" }).click();
  await owner.page.getByLabel("What should the diagram show?").fill("Anything");
  await owner.page.getByRole("button", { name: "Draw diagram" }).click();
  await expect(
    owner.page.getByRole("alert").filter({ hasText: "refused this server's key" }),
  ).toBeVisible();
  model.reply = answer;
  await owner.close();
});
