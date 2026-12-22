"use client";

import { useEffect } from "react";
import type { BoardConnection } from "@/lib/board/connection";
import type { CanvasController } from "@/lib/board/controller";
import { useUi, type Tool } from "@/lib/board/ui-store";

export const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  h: "pan",
  n: "sticky",
  r: "rect",
  o: "ellipse",
  t: "text",
  c: "connector",
  f: "frame",
};

export const selectAll = (controller: CanvasController, connection: BoardConnection) =>
  controller.select(connection.store.getAll().map((o) => o.id));

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  target.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]") !== null;

export function useShortcuts(controller: CanvasController, connection: BoardConnection) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return;
      const key = event.key.toLowerCase();
      const run = (action: () => void) => {
        event.preventDefault();
        action();
      };
      if (event.ctrlKey || event.metaKey) {
        if (key === "z") run(() => (event.shiftKey ? controller.redo() : controller.undo()));
        else if (key === "y") run(() => controller.redo());
        else if (key === "a") run(() => selectAll(controller, connection));
        else if (key === "d") run(() => controller.duplicate());
        else if (key === "=" || key === "+") run(() => controller.zoomBy(1.25));
        else if (key === "-") run(() => controller.zoomBy(0.8));
        else if (key === "0") run(() => controller.resetZoom());
        return;
      }
      if (event.altKey) return;
      const { selection } = useUi.getState();
      const step = event.shiftKey ? 24 : 4;
      const tool = TOOL_KEYS[key];
      if (tool && !event.shiftKey && (controller.canEdit || tool === "select" || tool === "pan")) {
        run(() => useUi.setState({ tool }));
      } else if (event.code === "Digit1" && event.shiftKey) run(() => controller.fit());
      else if (event.code === "Digit2" && event.shiftKey) run(() => controller.fit(selection));
      else if (key === "escape")
        run(() =>
          useUi.getState().tool === "select"
            ? controller.select([])
            : useUi.setState({ tool: "select" }),
        );
      else if (selection.length === 0) return;
      else if (key === "delete" || key === "backspace") run(() => controller.deleteSelection());
      else if (key === "enter" && selection.length === 1) run(() => controller.edit(selection[0]!));
      else if (key === "]") run(() => controller.restack("front"));
      else if (key === "[") run(() => controller.restack("back"));
      else if (key === "arrowleft") run(() => controller.nudge(-step, 0));
      else if (key === "arrowright") run(() => controller.nudge(step, 0));
      else if (key === "arrowup") run(() => controller.nudge(0, -step));
      else if (key === "arrowdown") run(() => controller.nudge(0, step));
    };

    // The browser's own copy and paste events need no clipboard permission.
    const onCopy = (event: ClipboardEvent) => {
      if (isTyping(event.target)) return;
      const text = controller.copy();
      if (!text) return;
      event.preventDefault();
      event.clipboardData?.setData("text/plain", text);
      if (event.type === "cut") controller.deleteSelection();
    };
    const onPaste = (event: ClipboardEvent) => {
      if (isTyping(event.target)) return;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      event.preventDefault();
      if (!controller.paste(text)) controller.pasteAsNote(text);
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("paste", onPaste);
    };
  }, [controller, connection]);
}
