"use client";

import {
  Circle,
  Frame,
  Hand,
  MousePointer2,
  Redo2,
  Square,
  StickyNote,
  Type,
  Undo2,
  MoveUpRight,
} from "lucide-react";
import { useEffect, useState } from "react";
import { IconButton } from "@/components/ui/overlay";
import { NOTE_COLORS } from "@/lib/board/palette";
import { useUi, type Tool } from "@/lib/board/ui-store";
import { cn } from "@/lib/utils";
import { useBoard, useCanEdit } from "./board-context";

const TOOLS: { tool: Tool; label: string; keys: string; icon: typeof Square; edits: boolean }[] = [
  { tool: "select", label: "Select", keys: "V", icon: MousePointer2, edits: false },
  { tool: "pan", label: "Pan", keys: "H", icon: Hand, edits: false },
  { tool: "sticky", label: "Sticky note", keys: "N", icon: StickyNote, edits: true },
  { tool: "rect", label: "Rectangle", keys: "R", icon: Square, edits: true },
  { tool: "ellipse", label: "Ellipse", keys: "O", icon: Circle, edits: true },
  { tool: "text", label: "Text", keys: "T", icon: Type, edits: true },
  { tool: "connector", label: "Connector", keys: "C", icon: MoveUpRight, edits: true },
  { tool: "frame", label: "Frame", keys: "F", icon: Frame, edits: true },
];

/** On the left on a desktop, along the bottom on a phone, where thumbs reach it. */
export function Toolbar() {
  const { controller } = useBoard();
  const tool = useUi((s) => s.tool);
  const canEdit = useCanEdit();
  const { canUndo, canRedo } = useUndoState();

  return (
    <div
      role="toolbar"
      aria-label="Tools"
      className="absolute bottom-3 left-1/2 z-20 flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-xl border bg-card p-1 shadow-md md:top-1/2 md:bottom-auto md:left-3 md:translate-x-0 md:-translate-y-1/2 md:flex-col md:overflow-visible"
    >
      {TOOLS.filter((t) => canEdit || !t.edits).map(({ tool: t, label, keys, icon: Icon }) => (
        <IconButton
          key={t}
          label={label}
          keys={keys}
          side="right"
          active={tool === t}
          onClick={() => useUi.setState({ tool: t })}
        >
          <Icon />
        </IconButton>
      ))}
      {canEdit && (
        <>
          <span className="mx-1 h-5 w-px shrink-0 bg-border md:mx-0 md:my-1 md:h-px md:w-5" />
          <IconButton
            label="Undo"
            keys="Ctrl Z"
            side="right"
            disabled={!canUndo}
            onClick={() => controller.undo()}
          >
            <Undo2 />
          </IconButton>
          <IconButton
            label="Redo"
            keys="Ctrl Shift Z"
            side="right"
            disabled={!canRedo}
            onClick={() => controller.redo()}
          >
            <Redo2 />
          </IconButton>
        </>
      )}
    </div>
  );
}

/** Beside the toolbar and not inside it: on a phone the toolbar scrolls, which cuts off its children. */
export function NoteColors() {
  const noteColor = useUi((s) => s.noteColor);
  const shown = useUi((s) => s.tool === "sticky");
  const canEdit = useCanEdit();
  if (!canEdit || !shown) return null;
  return (
    <div
      role="group"
      aria-label="Note color"
      className="absolute bottom-30 left-1/2 z-20 flex -translate-x-1/2 gap-1.5 rounded-xl border bg-card p-2 shadow-md md:top-[calc(50%-8.5rem)] md:bottom-auto md:left-16 md:grid md:translate-x-0 md:grid-cols-2"
    >
      {NOTE_COLORS.map(({ name, value }) => (
        <button
          key={value}
          type="button"
          aria-label={name}
          aria-pressed={noteColor === value}
          className={cn(
            "size-7 rounded-md border border-black/10 outline-offset-2",
            noteColor === value && "outline-2 outline-primary",
          )}
          style={{ background: value }}
          onClick={() => useUi.setState({ noteColor: value })}
        />
      ))}
    </div>
  );
}

function useUndoState() {
  const { undo } = useBoard().connection;
  const [state, setState] = useState({ canUndo: false, canRedo: false });
  useEffect(() => {
    const update = () => setState({ canUndo: undo.canUndo(), canRedo: undo.canRedo() });
    undo.on("stack-item-added", update);
    undo.on("stack-item-popped", update);
    undo.on("stack-cleared", update);
    return () => {
      undo.off("stack-item-added", update);
      undo.off("stack-item-popped", update);
      undo.off("stack-cleared", update);
    };
  }, [undo]);
  return state;
}
