import { appendUpdate, compactBoard, type Database } from "@mirro/database";
import type { Logger } from "@mirro/config";
import * as Y from "yjs";

export interface UpdateStoreOptions {
  debounceMs: number;
  snapshotEvery: number;
  /** Called after each write, to refresh the board's title and "last modified". */
  onStored?: (boardId: string) => Promise<void>;
}

const MAX_RETRY_DELAY_MS = 30_000;

/**
 * The write queue of one board: Yjs updates in, database rows out.
 *
 * Dragging a note makes dozens of updates a second, so waiting updates are merged into one
 * row. Someone who needs certainty (an API call) uses flush(), which returns only when
 * everything queued so far is stored.
 *
 * A failed write puts its updates back and tries again later. Nothing is dropped while the
 * process lives. If the process dies as well, browsers still hold their own edits and send
 * them again when they reconnect, and an API caller was never told that its call succeeded.
 */
class BoardQueue {
  private pending: Uint8Array[] = [];
  private queued = 0;
  private stored = 0;
  private writing: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private failures = 0;
  private compacting = false;
  private readonly boardId: string;
  private readonly db: Database;
  private readonly log: Logger;
  private readonly options: UpdateStoreOptions;
  private rowsSinceSnapshot: number;

  constructor(
    boardId: string,
    db: Database,
    log: Logger,
    options: UpdateStoreOptions,
    storedRows: number,
  ) {
    this.boardId = boardId;
    this.db = db;
    this.log = log;
    this.options = options;
    this.rowsSinceSnapshot = storedRows;
  }

  add(update: Uint8Array) {
    this.pending.push(update);
    this.queued++;
    this.schedule(this.options.debounceMs);
  }

  get isClean() {
    return this.stored === this.queued;
  }

  /** Resolves once everything added before this call is in the database. */
  async flush(): Promise<void> {
    const goal = this.queued;
    while (this.stored < goal) {
      this.writing ??= this.write().finally(() => (this.writing = null));
      await this.writing;
    }
  }

  private schedule(delay: number) {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.flush().catch(() => {}); // write() has logged it and planned the retry
    }, delay);
  }

  private async write() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const batch = this.pending;
    this.pending = [];
    try {
      await appendUpdate(
        this.db,
        this.boardId,
        batch.length === 1 ? batch[0]! : Y.mergeUpdates(batch),
      );
    } catch (error) {
      if (isMissingBoard(error)) {
        this.log.info({ boardId: this.boardId }, "board was deleted, dropping its unsaved updates");
        this.stored += batch.length;
        return;
      }
      this.pending = [...batch, ...this.pending];
      this.failures++;
      this.log.error(
        {
          err: error,
          boardId: this.boardId,
          waiting: this.pending.length,
          failures: this.failures,
        },
        "could not store updates, will retry",
      );
      this.schedule(Math.min(MAX_RETRY_DELAY_MS, 500 * 2 ** (this.failures - 1)));
      throw error;
    }
    this.failures = 0;
    this.stored += batch.length;
    this.rowsSinceSnapshot++;
    void this.options
      .onStored?.(this.boardId)
      .catch((err: unknown) =>
        this.log.warn({ err, boardId: this.boardId }, "after-store step failed"),
      );
    if (this.rowsSinceSnapshot >= this.options.snapshotEvery) void this.compact();
  }

  /** Runs beside normal writes: new updates simply stay in the log until the next time. */
  private async compact() {
    if (this.compacting) return;
    this.compacting = true;
    this.rowsSinceSnapshot = 0;
    try {
      const result = await compactBoard(this.db, this.boardId);
      const failed = result.status === "skipped" && result.reason === "corrupt-updates";
      this.log[failed ? "error" : "info"]({ boardId: this.boardId, ...result }, "compaction");
    } catch (err) {
      // The log is still complete, so nothing is lost and the next round tries again.
      this.log.error({ err, boardId: this.boardId }, "compaction failed");
    } finally {
      this.compacting = false;
    }
  }
}

/** PostgreSQL's foreign-key error: the board row is gone. */
function isMissingBoard(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2003";
}

export class UpdateStore {
  private readonly queues = new Map<string, BoardQueue>();
  private readonly db: Database;
  private readonly log: Logger;
  private readonly options: UpdateStoreOptions;

  constructor(db: Database, log: Logger, options: UpdateStoreOptions) {
    this.db = db;
    this.log = log;
    this.options = options;
  }

  /** Call when a board is loaded, with the number of rows its log already has. */
  open(boardId: string, storedRows: number) {
    this.queues.set(boardId, new BoardQueue(boardId, this.db, this.log, this.options, storedRows));
  }

  add(boardId: string, update: Uint8Array) {
    const queue = this.queues.get(boardId);
    if (!queue) throw new Error(`Board ${boardId} is not open`);
    queue.add(update);
  }

  async flush(boardId: string) {
    await this.queues.get(boardId)?.flush();
  }

  async close(boardId: string) {
    await this.flush(boardId);
    this.queues.delete(boardId);
  }

  get unsavedBoards(): number {
    return [...this.queues.values()].filter((q) => !q.isClean).length;
  }
}
