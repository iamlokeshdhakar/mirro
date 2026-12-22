import { ZodError } from "zod";

/** An error whose message is written for the person using the app. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }

  toBody() {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details === undefined ? {} : { details: this.details }),
      },
    };
  }
}

/** What the error handler needs from a request and reply, so this package needs no Fastify. */
interface RequestLike {
  log: { error: (data: object, message: string) => void };
  method: string;
  url: string;
}
interface ReplyLike {
  status(code: number): { send(body: unknown): unknown };
}

/** The one error handler of both HTTP services: always JSON, never an internal detail. */
export function errorHandler(error: unknown, request: RequestLike, reply: ReplyLike) {
  if (error instanceof HttpError) return reply.status(error.status).send(error.toBody());
  if (error instanceof ZodError) {
    const details = error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    const first = details[0];
    const message = first
      ? `${first.path ? `${first.path}: ` : ""}${first.message}`
      : "Invalid request";
    return reply.status(400).send(new HttpError(400, "invalid_request", message, details).toBody());
  }
  // Fastify's own errors, such as malformed JSON or a body that is too large.
  const status = (error as { statusCode?: number }).statusCode;
  if (status && status >= 400 && status < 500) {
    const code = status === 429 ? "rate_limited" : "invalid_request";
    return reply
      .status(status)
      .send(new HttpError(status, code, (error as Error).message).toBody());
  }
  request.log.error(
    { err: error, method: request.method, path: request.url.split("?")[0] },
    "request failed",
  );
  return reply
    .status(500)
    .send(new HttpError(500, "internal_error", "Something went wrong on our side.").toBody());
}
