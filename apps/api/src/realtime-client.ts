import { HttpError } from "@mirro/config";
import type {
  Actor,
  BoardComment,
  BoardObject,
  CreateCommentInput,
  CreateObjectInput,
  PatchObjectInput,
} from "@mirro/schemas";

const TIMEOUT_MS = 10_000;
/** Covers a quick restart of the realtime service, so callers don't notice it. */
const CONNECT_RETRY_DELAYS_MS = [100, 300, 900, 1_500];

const NEVER_CONNECTED = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** Carries one request to the realtime service. Normally over the network. */
export type Send = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal },
) => Promise<Response>;

/**
 * How the API reaches a board's document. The API never opens documents itself: the
 * realtime service is the only process that holds them.
 */
export class RealtimeClient {
  private readonly baseUrl: string;
  private readonly secret: string;

  private readonly send: Send;

  constructor(baseUrl: string, secret: string, send: Send = fetch) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.secret = secret;
    this.send = send;
  }

  async getObjects(boardId: string): Promise<BoardObject[]> {
    return (await this.call<{ objects: BoardObject[] }>("GET", `/boards/${boardId}/objects`))
      .objects;
  }

  async createObject(boardId: string, input: CreateObjectInput, actor: Actor, id?: string) {
    const body = { input, actor, id };
    return (await this.call<{ id: string }>("POST", `/boards/${boardId}/objects`, body)).id;
  }

  async updateObject(boardId: string, id: string, patch: PatchObjectInput): Promise<BoardObject> {
    const path = `/boards/${boardId}/objects/${id}`;
    return (await this.call<{ object: BoardObject }>("PATCH", path, { patch })).object;
  }

  async deleteObject(boardId: string, id: string) {
    await this.call("DELETE", `/boards/${boardId}/objects/${id}`);
  }

  async setTitle(boardId: string, title: string) {
    await this.call("PUT", `/boards/${boardId}/title`, { title });
  }

  async getComments(boardId: string): Promise<BoardComment[]> {
    return (await this.call<{ comments: BoardComment[] }>("GET", `/boards/${boardId}/comments`))
      .comments;
  }

  async addComment(
    boardId: string,
    input: CreateCommentInput,
    actor: Actor,
  ): Promise<BoardComment> {
    const body = { input, actor };
    return (await this.call<{ comment: BoardComment }>("POST", `/boards/${boardId}/comments`, body))
      .comment;
  }

  async setCommentResolved(boardId: string, id: string, resolved: boolean) {
    await this.call("PATCH", `/boards/${boardId}/comments/${id}`, { resolved });
  }

  async deleteComment(boardId: string, id: string) {
    await this.call("DELETE", `/boards/${boardId}/comments/${id}`);
  }

  /** Makes a role change apply to people who are connected right now. */
  async accessChanged(boardId: string, userId?: string) {
    await this.call("POST", `/boards/${boardId}/access-changed`, { userId });
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.connect(method, path, body);
    const payload = (await response.json().catch(() => null)) as
      (T & { error?: { code: string; message: string; details?: unknown } }) | null;
    if (response.ok && payload) return payload;
    // A refused secret is our own misconfiguration, not the caller's mistake.
    if (payload?.error && response.status !== 401) {
      const { code, message, details } = payload.error;
      throw new HttpError(response.status, code, message, details);
    }
    throw new Error(`Realtime service answered ${response.status} to ${method} ${path}`);
  }

  private async connect(method: string, path: string, body: unknown): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.send(`${this.baseUrl}/internal${path}`, {
          method,
          headers: {
            "x-internal-secret": this.secret,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        const code = (error as { cause?: { code?: string } }).cause?.code ?? "";
        const delay = CONNECT_RETRY_DELAYS_MS[attempt];
        // Repeat only when the request can't have arrived. After a timeout or a broken
        // connection the change may have been made, so repeating could create it twice.
        if (NEVER_CONNECTED.has(code) && delay !== undefined) {
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }
        throw new HttpError(
          503,
          "realtime_unavailable",
          "The collaboration service can't be reached right now. Try again shortly.",
        );
      }
    }
  }
}
