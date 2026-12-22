/** A failed job. The message is shown to the person who asked, so it holds no internal detail. */
export class JobError extends Error {
  /** Whether the same request could work a moment later. */
  readonly retry: boolean;

  constructor(message: string, options: { retry: boolean; cause?: unknown }) {
    super(message, { cause: options.cause });
    this.retry = options.retry;
  }
}

export const cutOff = () =>
  new JobError("The answer was too long for the AI model. Select fewer notes and try again.", {
    retry: false,
  });
export const declined = () =>
  new JobError("The AI model declined to answer this request.", { retry: false });
export const unusable = (cause?: unknown) =>
  new JobError("The AI model's answer couldn't be used. Try again.", { retry: true, cause });

/**
 * Turns an error of either SDK into one of ours. Both carry the HTTP status when there was an
 * answer. Without one it was the network, or our own time limit.
 */
export function fromProvider(error: unknown): JobError {
  if (error instanceof JobError) return error;
  const { status, code, name } = error as { status?: number; code?: string | null; name?: string };
  const make = (message: string, retry: boolean) => new JobError(message, { retry, cause: error });

  if (code === "insufficient_quota" || status === 402)
    return make("The AI provider's account has no credit left.", false);
  if (status === 401 || status === 403)
    return make("The AI provider refused this server's key.", false);
  // Providers retire models. The next attempt asks the next model, if there is one.
  if (status === 404) return make("The AI model set for this server doesn't exist.", true);
  if (status === 413)
    return make("That is too much text for the AI model. Select fewer notes.", false);
  if (status === 429) return make("The AI provider is busy. Try again in a minute.", true);
  if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 409)
    return make("The AI provider rejected the request.", false);
  if (name === "TimeoutError" || /abort|timeout/i.test(`${name} ${(error as Error).message}`))
    return make("The AI model took too long to answer. Try again.", true);
  return make("The AI provider can't be reached right now. Try again shortly.", true);
}
