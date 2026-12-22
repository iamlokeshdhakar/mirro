import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import type { BoardObject, Role } from "@mirro/schemas";

export interface EvalSession {
  boardId: string;
  tokens: Record<Role, string>;
}

export async function newSession(page: Page): Promise<EvalSession> {
  const response = await page.request.post("/api/eval/session");
  expect(response.ok()).toBe(true);
  const b = (await response.json()) as Record<string, string>;
  return {
    boardId: b["board_id"]!,
    tokens: {
      owner: b["owner_token"]!,
      editor: b["editor_token"]!,
      commenter: b["commenter_token"]!,
      viewer: b["viewer_token"]!,
    },
  };
}

/** Browser messages that are expected while a test cuts the network. */
const EXPECTED = /ERR_INTERNET_DISCONNECTED|WebSocket connection to|status of 401/;

/** A separate person: own cookies, own storage. Fails the test on an unexpected console error. */
export class Person {
  readonly errors: string[] = [];
  readonly context: BrowserContext;
  readonly page: Page;

  private constructor(context: BrowserContext, page: Page) {
    this.context = context;
    this.page = page;
    page.on(
      "console",
      (m) => m.type() === "error" && !EXPECTED.test(m.text()) && this.errors.push(m.text()),
    );
    page.on("pageerror", (e) => this.errors.push(e.message));
  }

  static async open(browser: Browser, session: EvalSession, role: Role): Promise<Person> {
    const context = await browser.newContext();
    const person = new Person(context, await context.newPage());
    await person.page.goto(`/board/${session.boardId}#token=${session.tokens[role]}`);
    await person.synced();
    return person;
  }

  synced = () => expect(this.page.getByTestId("sync-status")).toHaveText("Synced");
  canvas = () => this.page.getByTestId("canvas");
  objects = (type?: string) =>
    this.page.locator(type ? `[data-object-id][data-type=${type}]` : "[data-object-id]");
  note = (text: string) => this.objects("sticky").filter({ hasText: text });
  tool = (name: string) =>
    this.page
      .getByRole("toolbar", { name: "Tools" })
      .getByRole("button", { name, exact: true })
      .click();

  async addNote(text: string, x: number, y: number) {
    await this.tool("Sticky note");
    await this.canvas().click({ position: { x, y } });
    await this.page.keyboard.type(text);
    await this.page.keyboard.press("Escape");
    await expect(this.note(text)).toBeVisible();
  }

  async drag(from: { x: number; y: number }, to: { x: number; y: number }) {
    await this.page.mouse.move(from.x, from.y);
    await this.page.mouse.down();
    await this.page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
    await this.page.mouse.move(to.x, to.y, { steps: 5 });
    await this.page.mouse.up();
  }

  async close() {
    expect(this.errors).toEqual([]);
    await this.context.close();
  }
}

export async function listObjects(
  page: Page,
  session: EvalSession,
  role: Role = "owner",
): Promise<BoardObject[]> {
  const response = await page.request.get(`/api/boards/${session.boardId}/objects`, {
    headers: { authorization: `Bearer ${session.tokens[role]}` },
  });
  return ((await response.json()) as { objects: BoardObject[] }).objects;
}

export async function createObject(
  page: Page,
  session: EvalSession,
  data: object,
  role: Role = "editor",
) {
  const response = await page.request.post(`/api/boards/${session.boardId}/objects`, {
    headers: { authorization: `Bearer ${session.tokens[role]}` },
    data,
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

export const center = async (person: Person, text: string) => {
  const box = (await person.note(text).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
