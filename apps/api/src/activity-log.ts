import type { Logger } from "@mirro/config";
import type { Database, Prisma } from "@mirro/database";

/**
 * The audit trail. One write runs at a time, and what comes in meanwhile goes into the next one.
 * So a hundred changes at once take a few writes and not a hundred, which would keep every
 * database connection busy while people wait. A failure is logged and never undoes a change.
 */
export class ActivityLog {
  private waiting: Prisma.BoardActivityCreateManyInput[] = [];
  private writing: Promise<void> | null = null;
  private readonly db: Database;
  private readonly log: Pick<Logger, "warn">;

  constructor(db: Database, log: Pick<Logger, "warn">) {
    this.db = db;
    this.log = log;
  }

  record(boardId: string, userId: string, action: string, metadata: Prisma.InputJsonObject = {}) {
    this.waiting.push({ boardId, userId, action, metadata, createdAt: new Date() });
    this.writing ??= this.write();
  }

  async close() {
    await this.writing;
  }

  private async write() {
    while (this.waiting.length > 0) {
      const batch = this.waiting;
      this.waiting = [];
      try {
        await this.db.boardActivity.createMany({ data: batch });
      } catch {
        // One bad row, such as one of a board that was just deleted, must not cost the others.
        for (const row of batch) {
          await this.db.boardActivity
            .createMany({ data: row })
            .catch((err: unknown) =>
              this.log.warn({ err, boardId: row.boardId, action: row.action }, "not recorded"),
            );
        }
      }
    }
    // In the same step as the check above, so nothing can slip in between and be forgotten.
    this.writing = null;
  }
}
