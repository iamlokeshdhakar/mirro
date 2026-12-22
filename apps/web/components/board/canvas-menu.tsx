"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import {
  BringToFront,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Maximize,
  SendToBack,
  SquareDashedMousePointer,
  Trash2,
} from "lucide-react";
import type { ReactNode } from "react";
import { MenuItem, menuPopupClass, MenuSeparator } from "@/components/ui/overlay";
import { useUi } from "@/lib/board/ui-store";
import { toast } from "@/lib/toast";
import { useBoard, useCanEdit } from "./board-context";
import { selectAll } from "./use-shortcuts";

/** The right-click menu around the canvas. */
export function CanvasMenu({ children }: { children: ReactNode }) {
  const { controller, connection } = useBoard();
  const canEdit = useCanEdit();
  const hasSelection = useUi((s) => s.selection.length > 0);

  const copy = async () => {
    const text = controller.copy();
    if (text)
      await navigator.clipboard.writeText(text).catch(() => toast("Use Ctrl+C to copy", "error"));
  };
  const paste = async () => {
    const text = await navigator.clipboard.readText().catch(() => null);
    if (text === null) toast("Your browser blocked the clipboard. Use Ctrl+V to paste.", "error");
    else if (!controller.paste(text)) controller.pasteAsNote(text);
  };

  return (
    <ContextMenu.Root>
      {children}
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50">
          <ContextMenu.Popup className={menuPopupClass}>
            {hasSelection ? (
              <>
                <MenuItem onClick={() => void copy()} keys="Ctrl C">
                  <Copy /> Copy
                </MenuItem>
                {canEdit && (
                  <>
                    <MenuItem onClick={() => controller.duplicate()} keys="Ctrl D">
                      <CopyPlus /> Duplicate
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem onClick={() => controller.restack("front")} keys="]">
                      <BringToFront /> Bring to front
                    </MenuItem>
                    <MenuItem onClick={() => controller.restack("back")} keys="[">
                      <SendToBack /> Send to back
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem destructive onClick={() => controller.deleteSelection()} keys="Del">
                      <Trash2 /> Delete
                    </MenuItem>
                  </>
                )}
              </>
            ) : (
              <>
                {canEdit && (
                  <MenuItem onClick={() => void paste()} keys="Ctrl V">
                    <ClipboardPaste /> Paste
                  </MenuItem>
                )}
                <MenuItem onClick={() => selectAll(controller, connection)} keys="Ctrl A">
                  <SquareDashedMousePointer /> Select all
                </MenuItem>
                <MenuItem onClick={() => controller.fit()} keys="Shift 1">
                  <Maximize /> Fit to screen
                </MenuItem>
              </>
            )}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
