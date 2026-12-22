import Anthropic from "@anthropic-ai/sdk";
import { cutOff, declined, fromProvider, unusable } from "./errors.ts";
import type { ModelAnswer, ModelProvider, ModelRequest, ProviderSettings } from "./provider.ts";

export class AnthropicProvider implements ModelProvider {
  readonly name = "anthropic";
  readonly models: readonly string[];
  private readonly client: Anthropic;
  private readonly maxOutputTokens: number;

  constructor({ apiKey, models, maxOutputTokens, baseURL }: ProviderSettings) {
    this.models = models;
    this.maxOutputTokens = maxOutputTokens;
    // The queue does the retrying, where it is visible and limited. Two layers would multiply.
    this.client = new Anthropic({ apiKey, maxRetries: 0, ...(baseURL ? { baseURL } : {}) });
  }

  async ask({ model, system, content, schema, signal }: ModelRequest): Promise<ModelAnswer> {
    const message = await this.client.messages
      // Streamed, because a connection that stays silent for minutes may be cut on the way.
      .stream(
        {
          model,
          max_tokens: this.maxOutputTokens,
          system,
          messages: [{ role: "user", content }],
          output_config: { format: { type: "json_schema", schema } },
        },
        { signal },
      )
      .finalMessage()
      .catch((error: unknown) => {
        throw fromProvider(error);
      });

    if (message.stop_reason === "refusal") throw declined();
    if (
      message.stop_reason === "max_tokens" ||
      message.stop_reason === "model_context_window_exceeded"
    )
      throw cutOff();
    const text = message.content.findLast((block) => block.type === "text")?.text;
    if (message.stop_reason !== "end_turn" || !text) throw unusable(message.stop_reason);
    return {
      text,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    };
  }
}
