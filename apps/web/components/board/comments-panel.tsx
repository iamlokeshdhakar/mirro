"use client";

import { can, type BoardComment } from "@mirro/schemas";
import { Check, RotateCcw, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { colorOf } from "@/lib/board/palette";
import { useUi } from "@/lib/board/ui-store";
import { timeAgo } from "@/lib/time";
import { toastError } from "@/lib/toast";
import { useBoard, useComments, useConnection } from "./board-context";
import { SidePanel } from "./side-panel";

/** Written through the API and not into the document here: see the comment routes for why. */
export function CommentsPanel() {
  const { info, connection } = useBoard();
  const role = useConnection((s) => s.role);
  const offline = useConnection((s) => s.network !== "online");
  const comments = useComments();
  const selection = useUi((s) => s.selection);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const target = selection.length === 1 ? connection.store.get(selection[0]) : undefined;
  const sorted = [...comments].sort(
    (a, b) => Number(a.resolved) - Number(b.resolved) || (a.createdAt < b.createdAt ? 1 : -1),
  );
  const about = target ? sorted.filter((c) => c.objectId === target.id) : sorted;
  const others = target ? sorted.filter((c) => c.objectId !== target.id) : [];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await api("POST", `/api/boards/${info.board.id}/comments`, {
        text,
        objectId: target?.id ?? null,
      });
      setText("");
    } catch (error) {
      toastError(error); // the text stays in the field
    } finally {
      setBusy(false);
    }
  };

  return (
    <SidePanel title="Comments">
      {can(role, "board:comment") ? (
        <form onSubmit={(e) => void submit(e)} className="mb-5 space-y-2">
          <textarea
            aria-label="Comment"
            className="block min-h-20 w-full rounded-lg border border-input bg-background p-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
            placeholder={target ? "Comment on the selected object" : "Comment on the whole board"}
            maxLength={2_000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              {offline && "Comments need a connection"}
            </span>
            <Button type="submit" size="sm" disabled={!text.trim() || busy || offline}>
              Comment
            </Button>
          </div>
        </form>
      ) : (
        <p className="mb-4 text-sm text-muted-foreground">
          Viewers can read comments. Ask an owner for the commenter role to write one.
        </p>
      )}
      {about.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {target
            ? "Nothing about this object yet."
            : "No comments yet. Select an object to comment on it."}
        </p>
      )}
      <ul className="space-y-4">
        {about.map((c) => (
          <Comment key={c.id} comment={c} />
        ))}
      </ul>
      {others.length > 0 && (
        <>
          <h3 className="mt-6 mb-3 text-xs font-medium text-muted-foreground">
            Elsewhere on the board
          </h3>
          <ul className="space-y-4">
            {others.map((c) => (
              <Comment key={c.id} comment={c} />
            ))}
          </ul>
        </>
      )}
    </SidePanel>
  );
}

function Comment({ comment }: { comment: BoardComment }) {
  const { info, me, connection, controller } = useBoard();
  const role = useConnection((s) => s.role);
  const object = connection.store.get(comment.objectId);
  const mayChange =
    can(role, "board:edit") || (can(role, "board:comment") && comment.authorId === me.id);
  const path = `/api/boards/${info.board.id}/comments/${comment.id}`;
  return (
    <li className={comment.resolved ? "opacity-60" : ""}>
      <div className="flex items-center gap-2 text-xs">
        <span className="size-2 rounded-full" style={{ background: colorOf(comment.authorId) }} />
        <span className="font-medium">{comment.authorName}</span>
        <span className="text-muted-foreground">{timeAgo(comment.createdAt)}</span>
        {mayChange && (
          <span className="ml-auto flex">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={comment.resolved ? "Reopen" : "Resolve"}
              onClick={() =>
                void api("PATCH", path, { resolved: !comment.resolved }).catch(toastError)
              }
            >
              {comment.resolved ? <RotateCcw /> : <Check />}
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Delete comment"
              onClick={() => void api("DELETE", path).catch(toastError)}
            >
              <Trash2 />
            </Button>
          </span>
        )}
      </div>
      <p className="mt-1 text-sm break-words whitespace-pre-wrap">{comment.text}</p>
      {object && (
        <button
          type="button"
          className="mt-1 max-w-full truncate text-xs text-primary hover:underline"
          onClick={() => {
            controller.select([object.id]);
            controller.centerOn({ x: object.x + object.w / 2, y: object.y + object.h / 2 });
          }}
        >
          On: {object.text || object.type}
        </button>
      )}
    </li>
  );
}
