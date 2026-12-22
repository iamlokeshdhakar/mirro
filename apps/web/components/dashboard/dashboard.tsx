"use client";

import { can, type BoardView, type UserView, type WorkspaceView } from "@mirro/schemas";
import {
  Archive,
  ChevronsUpDown,
  LayoutGrid,
  LogOut,
  Plus,
  Search,
  Settings,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useState } from "react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/overlay";
import { api, ApiError, messageOf } from "@/lib/api";
import { forgetEverything } from "@/lib/board/local-copy";
import { colorOf } from "@/lib/board/palette";
import { signOut } from "@/lib/session";
import { toastError } from "@/lib/toast";
import { useApi } from "@/lib/use-api";
import { cn } from "@/lib/utils";
import { BoardCard } from "./board-card";
import { NewWorkspaceDialog, ProfileDialog, WorkspaceSettings } from "./settings";

type View = { kind: "recent" } | { kind: "archive" } | { kind: "workspace"; id: string };

export function Dashboard() {
  const router = useRouter();
  const [view, setView] = useState<View>({ kind: "recent" });
  const [search, setSearch] = useState("");
  const term = useDeferredValue(search.trim());
  const me = useApi<{ user: UserView }>("/api/auth/me");
  const spaces = useApi<{ workspaces: WorkspaceView[] }>("/api/workspaces");
  const query = new URLSearchParams({
    ...(term ? { search: term } : {}),
    ...(view.kind === "workspace" ? { workspaceId: view.id } : {}),
    ...(view.kind === "archive" ? { archived: "true" } : {}),
  });
  const boards = useApi<{ boards: BoardView[] }>(`/api/boards?${query}`);
  const [dialog, setDialog] = useState<"profile" | "new-workspace" | "settings" | null>(null);
  const [creating, setCreating] = useState(false);

  const signedOut = me.error instanceof ApiError && me.error.status === 401;
  useEffect(() => {
    if (signedOut) router.replace("/login?next=/dashboard");
  }, [signedOut, router]);

  const workspaces = spaces.data?.workspaces ?? [];
  const selected = view.kind === "workspace" ? workspaces.find((w) => w.id === view.id) : undefined;
  // New boards go to the open workspace, or else to the first one this person may add to.
  const target = selected ?? workspaces.find((w) => can(w.role, "board:edit"));
  const mayCreate = target !== undefined && can(target.role, "board:edit");

  const create = async () => {
    if (!target) return;
    setCreating(true);
    try {
      const { board } = await api<{ board: BoardView }>("POST", "/api/boards", {
        workspaceId: target.id,
      });
      router.push(`/board/${board.id}`);
    } catch (error) {
      toastError(error);
      setCreating(false);
    }
  };
  const leave = async () => {
    try {
      await signOut();
      forgetEverything();
      router.push("/");
    } catch (error) {
      toastError(error);
    }
  };

  const user = me.data?.user;
  if (signedOut) return null;
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <nav
        aria-label="Workspaces"
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b bg-card p-3 md:w-60 md:flex-col md:items-stretch md:border-r md:border-b-0"
      >
        <Logo className="shrink-0 px-2 md:mb-4 md:py-1" />
        <NavItem active={view.kind === "recent"} onClick={() => setView({ kind: "recent" })}>
          <LayoutGrid /> All boards
        </NavItem>
        <NavItem active={view.kind === "archive"} onClick={() => setView({ kind: "archive" })}>
          <Archive /> Archive
        </NavItem>
        <p className="mt-5 mb-1 hidden px-2.5 text-xs font-medium text-muted-foreground md:block">
          Workspaces
        </p>
        {spaces.loading && (
          <div className="hidden h-8 animate-pulse rounded-lg bg-muted md:block" />
        )}
        {workspaces.map((w) => (
          <NavItem
            key={w.id}
            active={view.kind === "workspace" && view.id === w.id}
            onClick={() => setView({ kind: "workspace", id: w.id })}
          >
            <Users /> <span className="truncate">{w.name}</span>
          </NavItem>
        ))}
        <NavItem onClick={() => setDialog("new-workspace")}>
          <Plus /> New workspace
        </NavItem>
        {user && (
          <div className="ml-auto md:mt-auto md:ml-0">
            <Menu
              align="start"
              trigger={
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-lg p-1.5 text-left text-sm hover:bg-muted"
                >
                  <span className="sr-only">Your account</span>
                  <span
                    aria-hidden="true"
                    className="grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold text-white"
                    style={{ background: colorOf(user.id) }}
                  >
                    {[...user.name][0]?.toUpperCase()}
                  </span>
                  <span className="hidden min-w-0 flex-1 truncate md:block">{user.name}</span>
                  <ChevronsUpDown className="hidden size-3.5 text-muted-foreground md:block" />
                </button>
              }
            >
              <MenuItem onClick={() => setDialog("profile")}>
                <Settings /> Profile
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={() => void leave()}>
                <LogOut /> Sign out
              </MenuItem>
            </Menu>
          </div>
        )}
      </nav>

      <main className="min-w-0 flex-1 p-5 md:p-8">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <h1 className="mr-auto text-xl font-semibold tracking-tight">
            {selected?.name ?? (view.kind === "archive" ? "Archive" : "All boards")}
          </h1>
          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search boards"
              placeholder="Search boards"
              className="pl-8"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {selected && (
            <Button
              variant="outline"
              size="lg"
              className="h-9"
              onClick={() => setDialog("settings")}
            >
              <Settings /> Settings
            </Button>
          )}
          {mayCreate && view.kind !== "archive" && (
            <Button size="lg" className="h-9" disabled={creating} onClick={() => void create()}>
              <Plus /> New board
            </Button>
          )}
        </div>

        {boards.error !== undefined && !signedOut && (
          <div
            role="alert"
            className="mb-4 flex items-center gap-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {messageOf(boards.error)}{" "}
            <Button size="sm" variant="outline" onClick={boards.reload}>
              Try again
            </Button>
          </div>
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
          {boards.loading &&
            [1, 2, 3].map((n) => (
              <div key={n} className="h-36 animate-pulse rounded-xl bg-muted" />
            ))}
          {boards.data?.boards.map((b) => (
            <BoardCard key={b.id} board={b} onChange={boards.reload} />
          ))}
        </div>
        {boards.data?.boards.length === 0 && (
          <div className="rounded-xl border border-dashed px-6 py-14 text-center">
            <p className="font-medium">
              {term
                ? `No board is called "${term}"`
                : view.kind === "archive"
                  ? "The archive is empty"
                  : "No boards yet"}
            </p>
            {!term && view.kind !== "archive" && (
              <>
                <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
                  Start a retro, a brainstorm or an architecture sketch, then share the link with
                  your team.
                </p>
                {mayCreate && (
                  <Button
                    size="lg"
                    className="mt-4 h-9"
                    disabled={creating}
                    onClick={() => void create()}
                  >
                    <Plus /> Create your first board
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </main>

      {user && dialog === "profile" && (
        <ProfileDialog user={user} onClose={() => setDialog(null)} onSaved={me.reload} />
      )}
      {dialog === "new-workspace" && (
        <NewWorkspaceDialog
          onClose={() => setDialog(null)}
          onCreated={(w) => {
            spaces.reload();
            setView({ kind: "workspace", id: w.id });
          }}
        />
      )}
      {user && selected && dialog === "settings" && (
        <WorkspaceSettings
          me={user}
          workspace={selected}
          onClose={() => setDialog(null)}
          onChange={spaces.reload}
        />
      )}
    </div>
  );
}

function NavItem({ active, ...props }: React.ComponentProps<"button"> & { active?: boolean }) {
  return (
    <button
      type="button"
      {...(active ? { "aria-current": "page" as const } : {})}
      className={cn(
        "flex h-8 shrink-0 items-center gap-2 rounded-lg px-2.5 text-sm whitespace-nowrap hover:bg-muted [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground",
        active && "bg-accent font-medium text-accent-foreground",
      )}
      {...props}
    />
  );
}
