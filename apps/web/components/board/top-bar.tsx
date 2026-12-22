"use client";

import { setTitle } from "@mirro/crdt";
import { ChevronRight, MessageSquare, Sparkles, UserPlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { LogoMark } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Hint, IconButton } from "@/components/ui/overlay";
import { colorOf } from "@/lib/board/palette";
import type { Participant } from "@/lib/board/connection";
import { useUi } from "@/lib/board/ui-store";
import {
  useBoard,
  useCanEdit,
  useComments,
  useConnection,
  useParticipants,
  useTitle,
} from "./board-context";
import { ShareDialog } from "./share-dialog";
import { SyncStatus } from "./status";

export function TopBar() {
  const { info } = useBoard();
  const role = useConnection((s) => s.role);
  const panel = useUi((s) => s.panel);
  const openComments = useComments().filter((c) => !c.resolved).length;
  const [sharing, setSharing] = useState(false);
  const toggle = (next: "ai" | "comments") =>
    useUi.setState({ panel: panel === next ? null : next });

  return (
    <header className="z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-card px-3">
      <Link href="/dashboard" aria-label="All boards" className="rounded-md p-1 hover:bg-muted">
        <LogoMark />
      </Link>
      <span className="hidden max-w-40 truncate text-sm text-muted-foreground lg:block">
        {info.board.workspaceName}
      </span>
      <ChevronRight className="hidden size-3.5 text-muted-foreground lg:block" aria-hidden="true" />
      <Title />
      <SyncStatus />
      {role !== "owner" && role !== "editor" && (
        <span className="hidden rounded-full bg-muted px-2 py-1 text-xs capitalize sm:block">
          {role}
        </span>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        <Avatars />
        <IconButton
          label="Comments"
          active={panel === "comments"}
          onClick={() => toggle("comments")}
          className="relative"
        >
          <MessageSquare />
          {openComments > 0 && (
            <span className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] text-primary-foreground">
              {openComments}
            </span>
          )}
        </IconButton>
        <Button
          variant={panel === "ai" ? "default" : "outline"}
          size="lg"
          aria-pressed={panel === "ai"}
          aria-label="AI facilitator"
          onClick={() => toggle("ai")}
        >
          <Sparkles /> <span className="hidden md:inline">AI facilitator</span>
        </Button>
        <Button size="lg" aria-label="Share" onClick={() => setSharing(true)}>
          <UserPlus /> <span className="hidden md:inline">Share</span>
        </Button>
      </div>
      <ShareDialog open={sharing} onOpenChange={setSharing} />
    </header>
  );
}

function Title() {
  const { connection } = useBoard();
  const title = useTitle();
  const canEdit = useCanEdit();
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    const next = draft?.trim().slice(0, 120);
    if (next && next !== title) setTitle(connection.doc, next);
    setDraft(null);
  };
  if (!canEdit) return <h1 className="truncate text-sm font-medium">{title}</h1>;
  return (
    <input
      aria-label="Board title"
      className="h-8 min-w-0 shrink truncate rounded-md bg-transparent px-1.5 text-sm font-medium outline-none hover:bg-muted focus:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
      // Grows with the title, within limits.
      style={{ width: `clamp(5rem, ${(draft ?? title).length + 2}ch, 20rem)` }}
      value={draft ?? title}
      maxLength={120}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

function Avatars() {
  const { me, controller } = useBoard();
  const others = useParticipants();
  // Somebody with two tabs open is still one person.
  const people = [
    ...new Map(others.filter((p) => p.user.id !== me.id).map((p) => [p.user.id, p])).values(),
  ];
  const initials = (name: string) =>
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => [...w][0] ?? "")
      .join("")
      .toUpperCase();
  const circle =
    "grid size-8 place-items-center rounded-full border-2 border-card text-[11px] font-semibold text-white";
  const goTo = (p: Participant) => p.cursor && controller.centerOn(p.cursor);
  return (
    <div
      className="flex -space-x-2"
      data-testid="avatars"
      aria-label="People on this board"
      role="group"
    >
      {people.slice(0, 4).map((p) => (
        <Hint key={p.user.id} label={`${p.user.name} (${p.user.role})`}>
          <button
            type="button"
            className={circle}
            style={{ background: colorOf(p.user.id) }}
            onClick={() => goTo(p)}
          >
            {initials(p.user.name)}
          </button>
        </Hint>
      ))}
      {people.length > 4 && (
        <span className={`${circle} bg-muted-foreground`}>+{people.length - 4}</span>
      )}
      <Hint label={`${me.name} (you)`}>
        <span className={`${circle} hidden sm:grid`} style={{ background: colorOf(me.id) }}>
          {initials(me.name)}
        </span>
      </Hint>
    </div>
  );
}
