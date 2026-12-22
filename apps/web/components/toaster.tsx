"use client";

import { X } from "lucide-react";
import { useToasts } from "@/lib/toast";
import { cn } from "@/lib/utils";

export function Toaster() {
  const { toasts, dismiss } = useToasts();
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === "error" ? "alert" : "status"}
          className={cn(
            "pointer-events-auto flex max-w-md items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm shadow-lg",
            t.tone === "error" ? "bg-destructive text-white" : "bg-foreground text-background",
          )}
        >
          {t.text}
          <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
            <X className="size-4 opacity-70 hover:opacity-100" />
          </button>
        </div>
      ))}
    </div>
  );
}
