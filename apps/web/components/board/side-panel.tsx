"use client";

import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useUi } from "@/lib/board/ui-store";

/** Beside the canvas on a desktop. On a phone it covers the lower part, so the board stays visible. */
export function SidePanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <aside
      aria-label={title}
      className="fixed inset-x-0 bottom-0 z-30 flex max-h-[65dvh] flex-col rounded-t-2xl border bg-card shadow-xl md:static md:max-h-none md:w-88 md:shrink-0 md:rounded-none md:border-0 md:border-l md:shadow-none"
    >
      <div className="flex items-center justify-between px-4 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close panel"
          onClick={() => useUi.setState({ panel: null })}
        >
          <X />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">{children}</div>
    </aside>
  );
}
