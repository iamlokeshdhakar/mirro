import type { Logger } from "pino";

const GRACE_MS = 15_000;

/** Runs `close` once when the host asks the process to stop, then exits. */
export function onShutdown(log: Logger, close: () => Promise<void>) {
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, "shutting down");
    // Hosts kill a process that takes too long, so leave on our own terms first.
    setTimeout(() => {
      log.error("shutdown took too long");
      process.exit(1);
    }, GRACE_MS).unref();
    close().then(
      () => process.exit(0),
      (err: unknown) => {
        log.error({ err }, "shutdown failed");
        process.exit(1);
      },
    );
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
