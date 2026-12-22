"use client";

import { can, type BoardView } from "@mirro/schemas";
import { Archive, ArchiveRestore, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { ConfirmDialog, Dialog, Menu, MenuItem, MenuSeparator } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { forgetBoard } from "@/lib/board/local-copy";
import { timeAgo } from "@/lib/time";
import { toast, toastError } from "@/lib/toast";

export function BoardCard({ board, onChange }: { board: BoardView; onChange: () => void }) {
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const archived = board.archivedAt !== null;
  const owns = can(board.role, "board:manage");
  const edits = can(board.role, "board:edit") && !archived;

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      setDialog(null);
      toast(done);
      onChange();
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  const path = `/api/boards/${board.id}`;
  const rename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = new FormData(event.currentTarget).get("title");
    void run(() => api("PATCH", path, { title }), "Renamed");
  };

  return (
    <article className="group relative flex h-36 flex-col justify-between rounded-xl border bg-card p-4 transition-shadow focus-within:ring-3 focus-within:ring-ring/40 hover:shadow-md">
      <div className="pr-8">
        <h2 className="line-clamp-2 font-medium">
          {/* The link covers the whole card, below the menu button. */}
          <Link
            href={`/board/${board.id}`}
            className="outline-none after:absolute after:inset-0 after:rounded-xl"
          >
            {board.title}
          </Link>
        </h2>
        <p className="mt-1 truncate text-xs text-muted-foreground">{board.workspaceName}</p>
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Changed {timeAgo(board.updatedAt)}</span>
        <span className="rounded-full bg-muted px-2 py-0.5 capitalize">{board.role}</span>
      </div>
      {(owns || edits) && (
        <div className="absolute top-2.5 right-2.5">
          <Menu
            trigger={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Options for ${board.title}`}
                disabled={busy}
              >
                <MoreHorizontal />
              </Button>
            }
          >
            {edits && (
              <MenuItem onClick={() => setDialog("rename")}>
                <Pencil /> Rename
              </MenuItem>
            )}
            {owns && (
              <>
                <MenuItem
                  onClick={() =>
                    void run(
                      () => api("PATCH", path, { archived: !archived }),
                      archived ? "Restored" : "Moved to the archive",
                    )
                  }
                >
                  {archived ? <ArchiveRestore /> : <Archive />} {archived ? "Restore" : "Archive"}
                </MenuItem>
                <MenuSeparator />
                <MenuItem destructive onClick={() => setDialog("delete")}>
                  <Trash2 /> Delete
                </MenuItem>
              </>
            )}
          </Menu>
        </div>
      )}
      <Dialog open={dialog === "rename"} onOpenChange={() => setDialog(null)} title="Rename board">
        <form onSubmit={rename} className="space-y-4">
          <Field
            label="Title"
            name="title"
            defaultValue={board.title}
            required
            maxLength={120}
            autoFocus
          />
          <Button type="submit" size="lg" disabled={busy}>
            Save
          </Button>
        </form>
      </Dialog>
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={() => setDialog(null)}
        title={`Delete "${board.title}"?`}
        description="The board, its comments and its history are removed for everyone. This can't be undone."
        action="Delete board"
        busy={busy}
        onConfirm={() =>
          void run(async () => {
            await api("DELETE", path);
            forgetBoard(board.id);
          }, "Board deleted")
        }
      />
    </article>
  );
}
