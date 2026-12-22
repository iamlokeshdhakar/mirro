import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

/**
 * TEST DOUBLE. This is not an AI model and is never part of a deployment.
 *
 * A small HTTP server that speaks just enough of OpenAI's and Anthropic's APIs to answer the
 * worker with what a test prepared. The worker runs unchanged and only gets another address
 * (AI_BASE_URL), so its real requests, checks and error handling are what is tested. How good a
 * real model's answers are can't be tested with it.
 */
export type Reply =
  /** The answer, as an object or as raw text, to test text that isn't JSON. */
  { answer: unknown; stop?: string } | { status: number; code?: string } | { hang: true };

export interface SeenRequest {
  path: string;
  system: string;
  content: any;
  schema: any;
  body: any;
}

export class FakeModel {
  readonly requests: SeenRequest[] = [];
  /** Decides on the reply to each request. */
  reply: (request: SeenRequest) => Reply;
  private readonly server = createServer((req, res) => void this.handle(req, res));

  constructor(reply: (request: SeenRequest) => Reply) {
    this.reply = reply;
  }

  start(port = 0): Promise<{ openai: string; anthropic: string }> {
    return new Promise((resolve) => {
      this.server.listen(port, "127.0.0.1", () => {
        const address = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
        resolve({ openai: `${address}/v1`, anthropic: address });
      });
    });
  }

  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const isAnthropic = req.url === "/v1/messages";
    const request: SeenRequest = {
      path: req.url ?? "",
      system: isAnthropic ? body.system : body.messages[0].content,
      content: JSON.parse(body.messages.at(-1).content),
      schema: isAnthropic
        ? body.output_config.format.schema
        : body.response_format.json_schema.schema,
      body,
    };
    this.requests.push(request);

    const reply = this.reply(request);
    if ("hang" in reply) return;
    if ("status" in reply) {
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "test", type: "test", code: reply.code } }));
      return;
    }
    const text = typeof reply.answer === "string" ? reply.answer : JSON.stringify(reply.answer);
    if (isAnthropic) streamMessage(res, text, reply.stop ?? "end_turn");
    else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "test",
          object: "chat.completion",
          model: body.model,
          choices: [
            {
              index: 0,
              finish_reason: reply.stop ?? "stop",
              message: { role: "assistant", content: text, refusal: null },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        }),
      );
    }
  }
}

function streamMessage(res: ServerResponse, text: string, stop: string) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type: string, data: object) =>
    res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send("message_start", {
    message: {
      id: "test",
      type: "message",
      role: "assistant",
      model: "test",
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 1 },
    },
  });
  send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  send("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
  send("content_block_stop", { index: 0 });
  send("message_delta", {
    delta: { stop_reason: stop, stop_sequence: null },
    usage: { output_tokens: 50 },
  });
  send("message_stop", {});
  res.end();
}
