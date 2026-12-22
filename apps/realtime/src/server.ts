import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import {
  AI_NOTICES,
  errorHandler,
  listenHost,
  type AiNotice,
  type Logger,
  type RealtimeEnv,
} from "@mirro/config";
import type { Database } from "@mirro/database";
import Fastify, { type FastifyBaseLogger } from "fastify";
import { Redis } from "ioredis";
import { WebSocketServer } from "ws";
import { BoardDocumentService } from "./board-document-service.ts";
import { createCollaboration } from "./collaboration.ts";
import { registerInternalApi } from "./internal-api.ts";

const COLLAB_PATH = "/collab";
const MAX_MESSAGE_BYTES = 5 * 1024 * 1024;

export function createRealtimeServer(env: RealtimeEnv, db: Database, log: Logger) {
  const { hocuspocus, store } = createCollaboration(env, db, log);
  const service = new BoardDocumentService(hocuspocus, store);
  const app = Fastify({ loggerInstance: log as FastifyBaseLogger, bodyLimit: 1024 * 1024 });
  app.setErrorHandler(errorHandler);

  // No query here, for the same reason as in the API's health check.
  app.get("/health", () => ({
    status: "ok",
    service: "realtime",
    openBoards: hocuspocus.getDocumentsCount(),
    connections: hocuspocus.getConnectionsCount(),
    boardsWithUnsavedChanges: store.unsavedBoards,
  }));
  registerInternalApi(app, env, db, hocuspocus, service);

  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    // Browsers always send Origin, so this stops other websites from using a visitor's
    // browser. Other clients can leave it out, and still need a valid token.
    const origin = request.headers.origin;
    const allowed = origin === undefined || env.ALLOWED_ORIGINS.includes(origin);
    if (pathname !== COLLAB_PATH || !allowed) {
      if (!allowed) log.warn({ origin }, "refused a WebSocket from an unknown origin");
      socket.end(
        `HTTP/1.1 ${allowed ? "404 Not Found" : "403 Forbidden"}\r\nConnection: close\r\n\r\n`,
      );
      return;
    }
    sockets.handleUpgrade(request, socket, head, (ws) => {
      const client = hocuspocus.handleConnection(ws, new Request("http://localhost" + COLLAB_PATH));
      ws.binaryType = "nodebuffer";
      ws.on("message", (data: Buffer) => client.handleMessage(new Uint8Array(data)));
      ws.on("close", (code, reason) => client.handleClose({ code, reason: reason.toString() }));
      ws.on("error", (err) => log.warn({ err }, "socket error"));
    });
  };
  app.server.on("upgrade", handleUpgrade);

  // The worker announces finished AI jobs here. Browsers also poll, so a missing Redis only
  // makes the result show up a little later.
  const redis = env.REDIS_URL ? new Redis(env.REDIS_URL, { maxRetriesPerRequest: null }) : null;
  redis?.on("error", (err) => log.warn({ err: err.message }, "redis unavailable"));
  redis?.subscribe(AI_NOTICES).catch((err: unknown) => log.warn({ err }, "subscribe failed"));
  redis?.on("message", (_channel, message) => {
    try {
      const { boardId, jobId, status } = JSON.parse(message) as AiNotice;
      hocuspocus.documents
        .get(boardId)
        ?.broadcastStateless(JSON.stringify({ type: "ai-job", jobId, status }));
    } catch (err) {
      log.warn({ err }, "ignored a malformed job notice");
    }
  });

  return {
    app,
    hocuspocus,
    store,
    service,
    /** Takes a WebSocket that arrived at another server of the same process. */
    handleUpgrade,
    listen: (port: number, host: string = listenHost()) => app.listen({ port, host }),
    /** Ends all live connections. Browsers come back by themselves. */
    disconnect: () => sockets.clients.forEach((ws) => ws.terminate()),
    /** Closes connections and saves every open board before returning. */
    async close() {
      redis?.disconnect();
      await hocuspocus.destroy();
      sockets.clients.forEach((ws) => ws.terminate());
      await app.close();
    },
  };
}
