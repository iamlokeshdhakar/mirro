import * as board from "@mirro/crdt";
import type { Hocuspocus } from "@hocuspocus/server";
import type {
  Actor,
  BoardComment,
  BoardObject,
  CreateCommentInput,
  CreateObjectInput,
  PatchObjectInput,
} from "@mirro/schemas";
import type * as Y from "yjs";
import type { ConnectionContext } from "./collaboration.ts";
import type { UpdateStore } from "./update-store.ts";

/** The change is in memory and visible, but could not be stored yet. */
export class NotStoredError extends Error {}

/**
 * Changes a board on behalf of the server: every API call ends up here.
 *
 * It works on the very same in-memory document that browsers are synced with. So a change
 * made here reaches them through the normal Yjs broadcast, and a read here sees what they
 * drew a moment ago. There is no second representation to keep in step.
 */
export class BoardDocumentService {
  private readonly hocuspocus: Hocuspocus<ConnectionContext>;
  private readonly store: UpdateStore;

  constructor(hocuspocus: Hocuspocus<ConnectionContext>, store: UpdateStore) {
    this.hocuspocus = hocuspocus;
    this.store = store;
  }

  getObjects(boardId: string): Promise<BoardObject[]> {
    return this.read(boardId, board.readObjects);
  }

  createObject(boardId: string, input: CreateObjectInput, actor: Actor, id?: string) {
    return this.write(boardId, (doc) => board.createObject(doc, input, actor, id));
  }

  updateObject(boardId: string, id: string, patch: PatchObjectInput): Promise<BoardObject> {
    return this.write(boardId, (doc) => {
      board.updateObject(doc, id, patch);
      return board.readObjects(doc).find((o) => o.id === id)!;
    });
  }

  deleteObject(boardId: string, id: string) {
    return this.write(boardId, (doc) => board.deleteObject(doc, id));
  }

  setTitle(boardId: string, title: string) {
    return this.write(boardId, (doc) => board.setTitle(doc, title));
  }

  addComment(boardId: string, input: CreateCommentInput, actor: Actor): Promise<BoardComment> {
    return this.write(boardId, (doc) => board.addComment(doc, input, actor));
  }

  setCommentResolved(boardId: string, id: string, resolved: boolean) {
    return this.write(boardId, (doc) => board.setCommentResolved(doc, id, resolved));
  }

  deleteComment(boardId: string, id: string) {
    return this.write(boardId, (doc) => board.deleteComment(doc, id));
  }

  getComments(boardId: string): Promise<BoardComment[]> {
    return this.read(boardId, board.readComments);
  }

  private read<T>(boardId: string, fn: (doc: Y.Doc) => T): Promise<T> {
    return this.withDocument(boardId, async (doc) => fn(doc));
  }

  /** Returns only after the change is in PostgreSQL. */
  private write<T>(boardId: string, fn: (doc: Y.Doc) => T): Promise<T> {
    return this.withDocument(boardId, async (doc) => {
      // Yjs changes run synchronously, so two API calls can never interleave inside one.
      const result = doc.transact(() => fn(doc), { source: "local" });
      try {
        await this.store.flush(boardId);
      } catch (cause) {
        throw new NotStoredError("The change could not be stored", { cause });
      }
      return result;
    });
  }

  private async withDocument<T>(boardId: string, fn: (doc: Y.Doc) => Promise<T>): Promise<T> {
    const connection = await this.openConnection(boardId);
    try {
      return await fn(connection.document!);
    } finally {
      // Leaves the document in memory for a while, so a burst of calls loads it only once.
      // Not awaited: this only plans the unloading, and saving is already done.
      void connection.disconnect({ unloadImmediately: false });
    }
  }

  private async openConnection(boardId: string) {
    for (;;) {
      const connection = await this.hocuspocus.openDirectConnection(boardId);
      // An idle board can be unloaded in the instant between finding it and registering this
      // connection. Changes to such a document would go nowhere, so take the new one instead.
      if (this.hocuspocus.documents.get(boardId) === connection.document) return connection;
      void connection.disconnect({ unloadImmediately: false });
    }
  }
}
