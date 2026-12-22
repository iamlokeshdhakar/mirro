"use client";

import { useEffect } from "react";

/** Lets a board that was opened before also open without a connection. See public/sw.js. */
export function useOfflineShell() {
  useEffect(() => {
    // Not in development, where files change under the same name.
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Only opening the page offline is lost. An open board keeps working offline.
    });
  }, []);
}
