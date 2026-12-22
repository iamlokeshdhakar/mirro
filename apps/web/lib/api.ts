import type { ApiErrorBody } from "@mirro/schemas";
import { create } from "zustand";

/** The API answered with an error. Its message is written for the person using the app. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
/** Nothing answered: offline, or the service is down. */
export class NetworkError extends Error {}

/**
 * On a small plan the server sleeps when nobody uses it, and needs about a minute to wake up.
 * This is true while someone waits for that, so the app can say so: see <WakingNotice>.
 */
export const useWaking = create<{ waiting: number }>(() => ({ waiting: 0 }));
const SLOW_MS = 4_000;
const GIVE_UP_MS = 180_000;
const RETRY_MS = 3_000;

export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  let shown = false;
  const show = setTimeout(() => {
    shown = true;
    useWaking.setState((s) => ({ waiting: s.waiting + 1 }));
  }, SLOW_MS);
  try {
    const end = Date.now() + GIVE_UP_MS;
    for (;;) {
      const answer = await send(method, path, body);
      if (answer.kind === "ok") return answer.data as T;
      // Nobody has acted on the request, or it only reads: it is safe to send it again.
      const again = answer.untouched || method === "GET";
      if (!again || Date.now() > end) {
        throw new NetworkError("Mirro can't be reached right now. Try again shortly.");
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  } finally {
    clearTimeout(show);
    if (shown) useWaking.setState((s) => ({ waiting: s.waiting - 1 }));
  }
}

type Answer = { kind: "ok"; data: unknown } | { kind: "not-reached"; untouched: boolean };

async function send(method: string, path: string, body: unknown): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new NetworkError("You seem to be offline. Check your connection and try again.");
  }
  const text = await response.text();
  // The API itself only answers with JSON or with nothing. Anything else is from the host in
  // front of it: an error page, or the page it shows while the server starts.
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    if (response.ok || response.status >= 500) {
      // After a 502 or 504 the API may have done the work and only its answer got lost.
      return { kind: "not-reached", untouched: response.ok || response.status === 503 };
    }
  }
  if (response.ok) return { kind: "ok", data };
  const error = (data as ApiErrorBody | undefined)?.error;
  if (!error && response.status >= 500) {
    return { kind: "not-reached", untouched: response.status === 503 };
  }
  throw new ApiError(
    response.status,
    error?.code ?? "unknown",
    error?.message ?? "Something went wrong",
  );
}

export const messageOf = (error: unknown) =>
  error instanceof ApiError || error instanceof NetworkError
    ? error.message
    : "Something went wrong. Try again.";
