"use client";

import type { BoardView, UserView } from "@mirro/schemas";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Logo } from "@/components/logo";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { api, ApiError, messageOf } from "@/lib/api";
import { forgetBoard, loadInfo, saveInfo, type BoardInfo } from "@/lib/board/local-copy";
import { useOfflineShell } from "@/lib/offline-shell";
import { signOut } from "@/lib/session";

// The editor needs a real browser (IndexedDB, WebSocket), so it is never rendered on a server.
const BoardEditor = dynamic(() => import("./board-editor").then((m) => m.BoardEditor), {
  ssr: false,
  loading: () => <BoardSkeleton />,
});

type State =
  | { kind: "loading" }
  | { kind: "ready"; info: BoardInfo }
  | { kind: "sign-in" }
  | { kind: "no-access" }
  | { kind: "missing" }
  | { kind: "error"; message: string };

/** Takes a token out of the address (#token=...), so it stays neither visible nor in the history. */
function takeTokenFromAddress(): string | null {
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (token) history.replaceState(null, "", location.pathname + location.search);
  return token;
}

async function openBoard(boardId: string): Promise<State> {
  try {
    const token = takeTokenFromAddress();
    if (token) await api("POST", "/api/auth/session", { token });
    const [{ user }, { board }, { url }] = await Promise.all([
      api<{ user: UserView }>("GET", "/api/auth/me"),
      api<{ board: BoardView }>("GET", `/api/boards/${boardId}`),
      api<{ url: string }>("POST", `/api/boards/${boardId}/realtime-token`),
    ]);
    const info: BoardInfo = { board, user, realtimeUrl: url };
    saveInfo(info);
    return { kind: "ready", info };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 401) return { kind: "sign-in" };
      if (error.status === 403 || error.status === 404) forgetBoard(boardId);
      if (error.status === 403) return { kind: "no-access" };
      if (error.status === 404) return { kind: "missing" };
    }
    // Offline, or the API is down: open the copy on this device.
    const info = loadInfo(boardId);
    return info ? { kind: "ready", info } : { kind: "error", message: messageOf(error) };
  }
}

/**
 * Someone who has opened this board before doesn't wait for a slow or sleeping server: after a
 * moment they get the copy on their device, and it syncs once the server answers.
 */
async function openSoon(boardId: string): Promise<State> {
  const hasToken = location.hash.includes("token="); // may be for another person than the copy
  const opening = openBoard(boardId);
  const info = hasToken ? null : loadInfo(boardId);
  if (!info) return opening;
  const copy = new Promise<State>((resolve) =>
    setTimeout(() => resolve({ kind: "ready", info }), 3_000),
  );
  return Promise.race([opening, copy]);
}

export function BoardLoader() {
  const [boardId, setBoardId] = useState("");
  const [state, setState] = useState<State>({ kind: "loading" });
  useOfflineShell();

  useEffect(() => {
    // Not a route parameter, because one static page serves all boards: see next.config.ts.
    const boardId = location.pathname.split("/")[2] ?? "";
    let current = true;
    const open = async () => {
      const next = await openSoon(boardId);
      if (!current) return;
      setBoardId(boardId);
      setState(next);
    };
    void open();
    // A new token can be put into the address of a page that is already open.
    const onHash = () => location.hash.includes("token=") && void open();
    window.addEventListener("hashchange", onHash);
    return () => {
      current = false;
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  switch (state.kind) {
    case "loading":
      return <BoardSkeleton />;
    case "ready":
      return <BoardEditor key={`${boardId}:${state.info.user.id}`} info={state.info} />;
    case "sign-in":
      return (
        <Notice title="Sign in to open this board">
          <SignInOptions boardId={boardId} />
        </Notice>
      );
    case "no-access":
      return (
        <Notice
          title="You don't have access to this board"
          text="Ask its owner for a share link, or open it with another account."
        >
          <SignInOptions boardId={boardId} signedIn />
        </Notice>
      );
    case "missing":
      return (
        <Notice
          title="This board doesn't exist"
          text="It may have been deleted, or the address is incomplete."
        />
      );
    case "error":
      return (
        <Notice title="The board can't be opened right now" text={state.message}>
          <Button size="lg" onClick={() => location.reload()}>
            Try again
          </Button>
        </Notice>
      );
  }
}

function SignInOptions({ boardId, signedIn = false }: { boardId: string; signedIn?: boolean }) {
  const router = useRouter();
  const [token, setToken] = useState("");
  const useToken = (event: FormEvent) => {
    event.preventDefault();
    location.hash = `token=${encodeURIComponent(token.trim())}`;
  };
  const switchAccount = async () => {
    await signOut().catch(() => {});
    router.push(`/login?next=/board/${boardId}`);
  };
  return (
    <div className="w-full space-y-6">
      {signedIn ? (
        <Button size="lg" onClick={() => void switchAccount()}>
          Use another account
        </Button>
      ) : (
        <Link href={`/login?next=/board/${boardId}`} className={buttonVariants({ size: "lg" })}>
          Sign in
        </Link>
      )}
      <form onSubmit={useToken} className="space-y-2 border-t pt-5 text-left">
        <label htmlFor="token" className="text-sm font-medium">
          Open with an access token
        </label>
        <div className="flex gap-2">
          <Input
            id="token"
            type="password"
            autoComplete="off"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <Button type="submit" size="lg" variant="outline">
            Open
          </Button>
        </div>
      </form>
    </div>
  );
}

export function Notice({
  title,
  text,
  children,
}: {
  title: string;
  text?: string;
  children?: ReactNode;
}) {
  return (
    <main className="grid flex-1 place-items-center p-6">
      <div className="flex w-full max-w-sm flex-col items-center gap-5 text-center">
        <Logo />
        <div>
          <h1 className="text-lg font-semibold">{title}</h1>
          {text && <p className="mt-1.5 text-sm text-muted-foreground">{text}</p>}
        </div>
        {children}
        <Link href="/dashboard" className="text-sm text-primary hover:underline">
          Go to your boards
        </Link>
      </div>
    </main>
  );
}

export function BoardSkeleton() {
  return (
    <div className="flex h-dvh flex-col" aria-busy="true" aria-label="Opening the board">
      <div className="flex h-14 items-center gap-3 border-b bg-card px-3">
        <div className="size-6 animate-pulse rounded bg-muted" />
        <div className="h-4 w-40 animate-pulse rounded bg-muted" />
      </div>
      <div className="flex-1 bg-canvas" />
    </div>
  );
}
