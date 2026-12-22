"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

/** Loads one URL, and again when it changes or when reload() is called. Null loads nothing. */
export function useApi<T>(path: string | null) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: unknown }>({ path });
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (path === null) return;
    let current = true;
    api<T>("GET", path).then(
      (data) => current && setState({ path, data }),
      (error: unknown) => current && setState((s) => ({ path, data: s.data, error })),
    );
    return () => {
      current = false; // a slower, older answer must not replace a newer one
    };
  }, [path, round]);

  const reload = useCallback(() => setRound((n) => n + 1), []);
  const settled = state.data !== undefined || state.error !== undefined;
  return { data: state.data, error: state.error, loading: path !== null && !settled, reload };
}
