import { pino, type Logger } from "pino";

export type { Logger };

/** JSON logs. Credentials are removed here, so a careless log call can't leak them. */
export function createLogger(service: string, level: string): Logger {
  return pino({
    level,
    base: { service },
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        'req.headers["x-internal-secret"]',
        "*.password",
        "*.token",
        "*.apiKey",
      ],
      remove: true,
    },
  });
}
