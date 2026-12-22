"use client";

import { Tooltip } from "@base-ui/react/tooltip";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { BoardConnection } from "@/lib/board/connection";
import { CanvasController } from "@/lib/board/controller";
import type { BoardInfo } from "@/lib/board/local-copy";
import { resetUi, useUi } from "@/lib/board/ui-store";
import { AiPanel } from "./ai-panel";
import {
  BoardContext,
  useBoard,
  useCanEdit,
  useConnection,
  useObjects,
  type OpenBoard,
} from "./board-context";
import { BoardSkeleton, Notice } from "./board-loader";
import { Canvas } from "./canvas";
import { CommentsPanel } from "./comments-panel";
import { Properties } from "./properties";
import { NoteColors, Toolbar } from "./toolbar";
import { TopBar } from "./top-bar";
import { useShortcuts } from "./use-shortcuts";
import { ZoomControls } from "./zoom-controls";

export function BoardEditor({ info }: { info: BoardInfo }) {
  const [board, setBoard] = useState<OpenBoard | null>(null);
  useEffect(() => {
    resetUi();
    const connection = new BoardConnection(info);
    const me = info.user;
    // The connection opens a socket and a database, so it must be made in an effect, which also
    // closes it. Making it while rendering would leave extra ones open.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBoard({ info, me, connection, controller: new CanvasController(connection, me) });
    return () => connection.destroy();
  }, [info]);

  if (!board) return <BoardSkeleton />;
  return (
    <BoardContext value={board}>
      <Tooltip.Provider>
        <Workspace />
      </Tooltip.Provider>
    </BoardContext>
  );
}

const CLOSED = {
  forbidden: {
    title: "You no longer have access to this board",
    text: "An owner changed who can open it.",
  },
  "not-found": { title: "This board was deleted", text: "An owner removed it." },
  unauthenticated: {
    title: "You have been signed out",
    text: "Reload the page to sign in again. Your changes are kept on this device.",
  },
};

function Workspace() {
  const { controller, connection } = useBoard();
  const panel = useUi((s) => s.panel);
  const closed = useConnection((s) => s.closed);
  const loaded = useConnection((s) => s.loaded);
  useShortcuts(controller, connection);

  if (closed) {
    return (
      <Notice {...CLOSED[closed]}>
        {closed === "unauthenticated" && (
          <Button size="lg" onClick={() => location.reload()}>
            Sign in again
          </Button>
        )}
      </Notice>
    );
  }
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <TopBar />
      <Banner />
      <div className="flex min-h-0 flex-1">
        <main className="relative min-w-0 flex-1 overflow-hidden">
          <Canvas />
          {loaded && <FirstView />}
          <Toolbar />
          <NoteColors />
          <Properties />
          <ZoomControls />
          <EmptyHint />
        </main>
        {panel === "ai" && <AiPanel />}
        {panel === "comments" && <CommentsPanel />}
      </div>
    </div>
  );
}

/** Shows all content once, when the board opens. After that the view belongs to the user. */
function FirstView() {
  const { controller } = useBoard();
  const objects = useObjects();
  const measured = useUi((s) => s.size.width > 0);
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !measured) return;
    if (objects.length > 0) done.current = true;
    controller.fit();
  }, [objects, measured, controller]);
  return null;
}

function EmptyHint() {
  const empty = useObjects().length === 0;
  const canEdit = useCanEdit();
  const known = useConnection((s) => s.everSynced || (s.loaded && s.network === "offline"));
  const busy = useUi((s) => s.drawing !== null || s.connecting !== null);
  if (!empty || !known || busy) return null;
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center p-8 text-center">
      <div>
        <p className="font-medium">This board is empty</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {canEdit
            ? "Double-click anywhere to add a note, or pick a tool."
            : "Nothing has been added yet."}
        </p>
      </div>
    </div>
  );
}

function Banner() {
  const { connection } = useBoard();
  const archived = useConnection((s) => s.archived);
  const canEdit = useCanEdit();
  const stuck = useConnection((s) => s.network === "online" && s.everSynced && !s.synced);
  const [confirmed, setConfirmed] = useState(false);

  // Edits made offline by somebody whose role was lowered meanwhile. The server refuses them,
  // so say so and don't let the person believe they were shared.
  const refused = !canEdit && stuck;
  useEffect(() => {
    const timer = setTimeout(() => setConfirmed(refused), refused ? 2_000 : 0);
    return () => clearTimeout(timer);
  }, [refused]);

  if (refused && confirmed) {
    const discard = async () => {
      await connection.discardLocalCopy();
      location.reload();
    };
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 border-b bg-amber-50 px-4 py-2 text-sm text-amber-950"
      >
        Some changes on this device can&apos;t be saved, because you can no longer edit this board.
        <Button size="sm" variant="outline" onClick={() => void discard()}>
          Discard them
        </Button>
      </div>
    );
  }
  if (!archived) return null;
  return (
    <div className="border-b bg-muted px-4 py-2 text-sm">
      This board is archived. An owner can restore it from the dashboard.
    </div>
  );
}
