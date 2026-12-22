import { getBoardAccess, readToken } from "@mirro/auth";
import type { Logger, RealtimeEnv } from "@mirro/config";
import { getTitle } from "@mirro/crdt";
import { loadBoard, type Database } from "@mirro/database";
import { can, type Role } from "@mirro/schemas";
import { Hocuspocus } from "@hocuspocus/server";
import * as Y from "yjs";
import { UpdateStore } from "./update-store.ts";

export interface ConnectionContext {
  user: { id: string; name: string };
  role: Role;
}

export type RefusalReason = "unauthenticated" | "forbidden" | "not-found" | "unavailable";

/**
 * Hocuspocus sends `reason` to the browser, which decides from it whether to try again.
 * It prints every error that has a message, and a refused visitor is no fault of ours, so
 * the message stays empty. Real faults are logged where they happen.
 */
class Refused extends Error {
  readonly reason: RefusalReason;
  constructor(reason: RefusalReason) {
    super("");
    this.reason = reason;
  }
}

const TOUCH_INTERVAL_MS = 5_000;

/**
 * Hocuspocus runs the Yjs sync protocol and keeps one document per board in memory.
 * The hooks here add what is Mirro's own: who may join, loading, and saving.
 */
export function createCollaboration(env: RealtimeEnv, db: Database, log: Logger) {
  const lastTouched = new Map<string, number>();

  // The document holds the title, so it can be edited live and offline. This copies it to
  // the boards table, which the dashboard lists from.
  async function touchBoard(boardId: string, force = false) {
    const now = Date.now();
    if (!force && now - (lastTouched.get(boardId) ?? 0) < TOUCH_INTERVAL_MS) return;
    lastTouched.set(boardId, now);
    const document = hocuspocus.documents.get(boardId);
    const title = document && getTitle(document);
    await db.board.updateMany({
      where: { id: boardId },
      data: { updatedAt: new Date(), ...(title ? { title } : {}) },
    });
  }

  const store = new UpdateStore(db, log, {
    debounceMs: env.PERSIST_DEBOUNCE_MS,
    snapshotEvery: env.SNAPSHOT_EVERY_UPDATES,
    onStored: touchBoard,
  });

  const hocuspocus: Hocuspocus<ConnectionContext> = new Hocuspocus<ConnectionContext>({
    quiet: true,
    // onStoreDocument only decides when an idle board leaves memory. Saving starts with
    // each change (see onLoadDocument), so this delay never puts data at risk.
    unloadImmediately: false,
    debounce: env.DOCUMENT_IDLE_MS,
    maxDebounce: env.DOCUMENT_IDLE_MS * 10,
    authenticationTimeout: 10_000,
    maxPendingDocuments: 5,

    async onAuthenticate({ token, documentName, connectionConfig }) {
      const user = await readToken(env.AUTH_SECRET, token, ["realtime", "api"]);
      if (!user) throw new Refused("unauthenticated");
      const access = await getBoardAccess(db, user.id, documentName).catch((error: unknown) => {
        log.error({ err: error, boardId: documentName }, "could not check access");
        throw new Refused("unavailable");
      });
      if (access.status === "not-found") throw new Refused("not-found");
      if (access.status === "no-access") throw new Refused("forbidden");
      // Hocuspocus ignores every document change that arrives on a read-only connection.
      connectionConfig.readOnly = access.archived || !can(access.role, "board:edit");
      return { user, role: access.role } satisfies ConnectionContext;
    },

    async onLoadDocument({ document, documentName }) {
      try {
        const recovered = await loadBoard(db, documentName);
        if (recovered.corruptIds.length > 0 || recovered.hasGaps) {
          log.error(
            {
              boardId: documentName,
              corrupt: recovered.corruptIds.map(String),
              gaps: recovered.hasGaps,
            },
            "board loaded without its damaged updates; they are kept in the log",
          );
        }
        Y.applyUpdate(document, Y.encodeStateAsUpdate(recovered.doc));
        recovered.doc.destroy();
        store.open(documentName, recovered.pendingUpdates);
        // Yjs calls this inside the change itself. Hocuspocus's own onChange hook runs a
        // moment later, which would let an API call ask "is everything stored?" before its
        // own change had been queued, and get a wrong yes.
        document.on("update", (update: Uint8Array) => store.add(documentName, update));
      } catch (error) {
        log.error({ err: error, boardId: documentName }, "could not load board");
        throw new Refused("unavailable");
      }
      return document;
    },

    // Presence names come from the token. A browser may only move its own cursor, and can't
    // pretend to be someone else or remove another person.
    async beforeHandleAwareness({ states, removedClients, connection, context, document }) {
      if (!connection || !context) return;
      const belongsToSomeoneElse = (clientId: number) =>
        document
          .getConnections()
          .some(
            (other) =>
              other !== connection &&
              (other.context as ConnectionContext).user.id !== context.user.id &&
              document.getClients(other).has(clientId),
          );
      for (const [clientId, state] of states) {
        if (belongsToSomeoneElse(clientId)) states.delete(clientId);
        else state["user"] = { id: context.user.id, name: context.user.name, role: context.role };
      }
      for (const clientId of removedClients) {
        if (belongsToSomeoneElse(clientId)) removedClients.delete(clientId);
      }
    },

    // Throwing here keeps the document in memory, so unsaved work outlives a database outage.
    async onStoreDocument({ documentName }) {
      await store.flush(documentName);
    },
    async beforeUnloadDocument({ documentName }) {
      await store.flush(documentName);
      await touchBoard(documentName, true).catch(() => {}); // only refreshes the dashboard
    },
    async afterUnloadDocument({ documentName }) {
      lastTouched.delete(documentName);
      await store.close(documentName);
    },
  });

  // Boards that are only in memory because the database was down when they went idle.
  const retryTimer = setInterval(() => hocuspocus.retryFailedStores(), 30_000);
  retryTimer.unref();

  return { hocuspocus, store };
}

/** Applies a changed role to people who are already connected. */
export async function refreshAccess(
  hocuspocus: Hocuspocus<ConnectionContext>,
  db: Database,
  boardId: string,
  userId?: string,
) {
  const document = hocuspocus.documents.get(boardId);
  if (!document) return;
  for (const connection of document.getConnections()) {
    const context = connection.context as ConnectionContext;
    if (userId && context.user.id !== userId) continue;
    const access = await getBoardAccess(db, context.user.id, boardId);
    if (access.status !== "ok") {
      connection.sendStateless(JSON.stringify({ type: "access-revoked" }));
      connection.close({ code: 4403, reason: "forbidden" });
      continue;
    }
    context.role = access.role;
    connection.readOnly = access.archived || !can(access.role, "board:edit");
    connection.sendStateless(
      JSON.stringify({ type: "access-changed", role: access.role, archived: access.archived }),
    );
  }
}
