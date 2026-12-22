"use client";

import { Maximize, Minus, Plus } from "lucide-react";
import { Hint, IconButton } from "@/components/ui/overlay";
import { useUi } from "@/lib/board/ui-store";
import { useBoard } from "./board-context";

export function ZoomControls() {
  const { controller } = useBoard();
  const zoom = useUi((s) => s.camera.zoom);
  return (
    <div className="absolute right-3 bottom-16 z-10 flex items-center gap-0.5 rounded-xl border bg-card p-1 shadow-md md:bottom-3">
      <IconButton
        label="Zoom out"
        keys="Ctrl -"
        side="top"
        className="hidden md:inline-flex"
        onClick={() => controller.zoomBy(0.8)}
      >
        <Minus />
      </IconButton>
      <Hint label="Reset to 100%" keys="Ctrl 0" side="top">
        <button
          type="button"
          data-testid="zoom"
          className="h-9 w-13 rounded-lg text-xs font-medium tabular-nums hover:bg-muted"
          onClick={() => controller.resetZoom()}
        >
          {Math.round(zoom * 100)}%
        </button>
      </Hint>
      <IconButton
        label="Zoom in"
        keys="Ctrl +"
        side="top"
        className="hidden md:inline-flex"
        onClick={() => controller.zoomBy(1.25)}
      >
        <Plus />
      </IconButton>
      <IconButton label="Fit to screen" keys="Shift 1" side="top" onClick={() => controller.fit()}>
        <Maximize />
      </IconButton>
    </div>
  );
}
