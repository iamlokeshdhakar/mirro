import { z } from "zod";

const secret = z.string().min(32, "Use at least 32 characters (openssl rand -hex 32)");
const list = z.string().transform((v) =>
  v
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean),
);
const flag = z.enum(["true", "false"]).transform((v) => v === "true");
const port = z.coerce.number().int().min(1).max(65535);
const count = z.coerce.number().int().min(1);

const common = {
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "silent"]).default("info"),
  DATABASE_URL: z.url(),
  DATABASE_POOL_SIZE: count.default(10),
};

export const apiEnv = z.object({
  ...common,
  // Hosts say which port to use through PORT.
  PORT: port.default(4000),
  REDIS_URL: z.url(),
  AUTH_SECRET: secret,
  INTERNAL_API_SECRET: secret,
  REALTIME_INTERNAL_URL: z.url().default("http://localhost:4001"),
  /** Browser origins that may call the API with cookies. */
  ALLOWED_ORIGINS: list.default(["http://localhost:3000"]),
  /** What browsers connect to. Sent with the board, so the web build doesn't contain it. */
  PUBLIC_REALTIME_URL: z.url().default("ws://localhost:4001/collab"),
  ENABLE_EVAL_API: flag.default(false),
  SESSION_TTL_HOURS: count.default(24 * 7),
  EVAL_TOKEN_TTL_HOURS: count.default(72),
  /** Requests a minute for one user, or for one address when signed out. */
  RATE_LIMIT_PER_MINUTE: count.default(6000),
  AI_JOBS_PER_USER_PER_HOUR: count.default(30),
  /** Number of proxies in front of the API, so the caller's own address is used. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
});

export const realtimeEnv = z.object({
  ...common,
  PORT: port.default(4001),
  /** Optional: only carries "AI job finished" notices. Collaboration works without it. */
  REDIS_URL: z.url().optional(),
  AUTH_SECRET: secret,
  INTERNAL_API_SECRET: secret,
  ALLOWED_ORIGINS: list.default(["http://localhost:3000"]),
  /** Fold the update log into a snapshot after this many stored updates. */
  SNAPSHOT_EVERY_UPDATES: count.default(200),
  /** Longest wait before browser edits are written. API calls are written at once. */
  PERSIST_DEBOUNCE_MS: z.coerce.number().int().min(0).default(50),
  /** Keep a board in memory this long after its last use. */
  DOCUMENT_IDLE_MS: z.coerce.number().int().min(0).default(60_000),
});

export const workerEnv = z.object({
  ...common,
  /** Only used for the health check. */
  PORT: port.default(4002),
  REDIS_URL: z.url(),
  /** Without a key and a model it counts as none. Boards must not go down with the AI. */
  AI_PROVIDER: z.enum(["openai", "anthropic", "none"]).default("none"),
  AI_API_KEY: z.string().optional(),
  /** One name, or several with commas between them: see modelFor() in the worker. */
  AI_MODEL: z.string().optional(),
  /** Any endpoint that speaks OpenAI's or Anthropic's API. Unset means their own. */
  AI_BASE_URL: z.url().optional(),
  AI_TIMEOUT_MS: count.default(120_000),
  /** Models that think first count that as output too, so this has to leave room. */
  AI_MAX_OUTPUT_TOKENS: count.default(16_000),
  /** Jobs at the same time, and at most this many started a minute, over all users. */
  AI_CONCURRENCY: count.default(2),
  AI_JOBS_PER_MINUTE: count.default(20),
});

export type ApiEnv = z.infer<typeof apiEnv>;
export type RealtimeEnv = z.infer<typeof realtimeEnv>;
export type WorkerEnv = z.infer<typeof workerEnv>;

/** Stops the process at start-up, naming what is wrong but never printing the values. */
export function loadEnv<T extends z.ZodType>(schema: T, source: NodeJS.ProcessEnv): z.infer<T> {
  // Hosting dashboards often save an unset variable as an empty string.
  const present = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ""));
  const parsed = schema.safeParse(present);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
  throw new Error(`Invalid environment configuration:\n${problems.join("\n")}`);
}
