"use client";

import { useEffect } from "react";
import { useWaking } from "@/lib/api";

/**
 * Says why nothing seems to happen when an answer takes long. The browser can't tell a sleeping
 * server from a slow one, so the text doesn't claim to know.
 */
export function WakingNotice() {
  const waiting = useWaking((s) => s.waiting > 0);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-0 z-[60] px-4">
      {waiting && (
        <div
          role="status"
          className="mx-auto mt-3 flex w-fit max-w-md items-center gap-3 rounded-lg bg-foreground px-4 py-3 text-sm text-background shadow-lg"
        >
          <span className="size-2 shrink-0 animate-pulse rounded-full bg-primary-foreground" />
          <span>
            Still working on it. If nobody used Mirro for a while, the server has to start first,
            and that can take about a minute.
          </span>
        </div>
      )}
    </div>
  );
}

/** Wakes the server while a visitor still reads the page, so signing in doesn't have to wait. */
export function WakeServer() {
  useEffect(() => {
    void fetch("/api/health").catch(() => {});
  }, []);
  return null;
}
