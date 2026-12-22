import OpenAI from "openai";
import { cutOff, declined, fromProvider, unusable } from "./errors.ts";
import type { ModelAnswer, ModelProvider, ModelRequest, ProviderSettings } from "./provider.ts";

/** OpenAI, and every provider that offers the same API at its own address (AI_BASE_URL). */
export class OpenAiProvider implements ModelProvider {
  readonly name = "openai";
  readonly models: readonly string[];
  private readonly client: OpenAI;
  private readonly maxOutputTokens: number;

  constructor({ apiKey, models, maxOutputTokens, baseURL }: ProviderSettings) {
    this.models = models;
    this.maxOutputTokens = maxOutputTokens;
    // The queue does the retrying, where it is visible and limited. Two layers would multiply.
    this.client = new OpenAI({ apiKey, maxRetries: 0, ...(baseURL ? { baseURL } : {}) });
  }

  async ask({
    model,
    system,
    content,
    schema,
    schemaName,
    signal,
  }: ModelRequest): Promise<ModelAnswer> {
    // Chat Completions and not the newer Responses API, because other providers offer this one.
    const completion = await this.client.chat.completions
      .create(
        {
          model,
          max_completion_tokens: this.maxOutputTokens,
          messages: [
            { role: "system", content: system },
            { role: "user", content },
          ],
          response_format: {
            type: "json_schema",
            json_schema: { name: schemaName, schema, strict: true },
          },
        },
        { signal },
      )
      .catch((error: unknown) => {
        throw fromProvider(error);
      });

    const choice = completion.choices[0];
    if (choice?.message.refusal || choice?.finish_reason === "content_filter") throw declined();
    if (choice?.finish_reason === "length") throw cutOff();
    if (!choice?.message.content) throw unusable(choice?.finish_reason);
    return {
      text: choice.message.content,
      inputTokens: completion.usage?.prompt_tokens ?? 0,
      outputTokens: completion.usage?.completion_tokens ?? 0,
    };
  }
}
