import type { WorkerEnv } from "@mirro/config";
import { JobError } from "./errors.ts";

export interface ModelRequest {
  model: string;
  /** The rules, written by us. */
  system: string;
  /** What people wrote. Always a separate message, never mixed into the rules. */
  content: string;
  /** JSON Schema the answer has to follow. */
  schema: Record<string, unknown>;
  schemaName: string;
  signal: AbortSignal;
}

export interface ModelAnswer {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

/** The only thing the rest of the worker knows about a model. */
export interface ModelProvider {
  readonly name: string;
  /** The best first. Each further attempt of a job asks the next one: see modelFor(). */
  readonly models: readonly string[];
  ask(request: ModelRequest): Promise<ModelAnswer>;
}

/** Stands in when no provider is set up. It says so instead of making something up. */
const noProvider: ModelProvider = {
  name: "none",
  models: ["none"],
  ask: () =>
    Promise.reject(
      new JobError("The AI facilitator isn't set up on this server yet.", { retry: false }),
    ),
};

/** Loads only the library that is used, which saves memory and time at the start. */
export async function createProvider(env: WorkerEnv): Promise<ModelProvider> {
  const models = (env.AI_MODEL ?? "").split(",").flatMap((name) => name.trim() || []);
  if (env.AI_PROVIDER === "none" || !env.AI_API_KEY || models.length === 0) return noProvider;
  const settings = {
    apiKey: env.AI_API_KEY,
    models,
    maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
    ...(env.AI_BASE_URL ? { baseURL: env.AI_BASE_URL } : {}),
  };
  if (env.AI_PROVIDER === "anthropic") {
    const { AnthropicProvider } = await import("./anthropic.ts");
    return new AnthropicProvider(settings);
  }
  const { OpenAiProvider } = await import("./openai.ts");
  return new OpenAiProvider(settings);
}

export interface ProviderSettings {
  apiKey: string;
  models: string[];
  maxOutputTokens: number;
  baseURL?: string;
}
