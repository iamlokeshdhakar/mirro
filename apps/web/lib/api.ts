import type { ApiErrorBody } from "@mirro/schemas";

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

export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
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
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined; // an error page from a proxy in between
  }
  if (response.ok) return data as T;
  const error = (data as ApiErrorBody | undefined)?.error;
  // A proxy's own 502 to 504 means the API didn't answer.
  if (!error && response.status >= 500) {
    throw new NetworkError("Mirro can't be reached right now. Try again shortly.");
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
