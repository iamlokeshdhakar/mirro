"use client";

import { ROLES, type MemberView, type Role } from "@mirro/schemas";
import { Copy, LoaderCircle, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { Dialog } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { toast, toastError } from "@/lib/toast";
import { useApi } from "@/lib/use-api";
import { useBoard, useConnection } from "./board-context";

export function ShareDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const isOwner = useConnection((s) => s.role === "owner");
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Share this board"
      wide
      description={
        isOwner
          ? "Invite people by link or by email, and choose what they may do."
          : "Only an owner can invite people or change roles."
      }
    >
      <div className="space-y-6">
        {isOwner && <ShareLink />}
        <Members open={open} isOwner={isOwner} />
      </div>
    </Dialog>
  );
}

function ShareLink() {
  const { info } = useBoard();
  const [role, setRole] = useState<"editor" | "commenter" | "viewer">("editor");
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const path = `/api/boards/${info.board.id}/invites`;

  const create = async () => {
    setBusy(true);
    try {
      const { invite } = await api<{ invite: { token: string } }>("POST", path, { role });
      // After the #, so the secret isn't sent to a server or written to its logs.
      const url = `${location.origin}/invite#${invite.token}`;
      setLink(url);
      await navigator.clipboard.writeText(url).then(
        () => toast("Link copied"),
        () => {}, // it is shown below, ready to copy by hand
      );
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  const revoke = async () => {
    try {
      await api("DELETE", path);
      setLink(null);
      toast("All links to this board are turned off");
    } catch (error) {
      toastError(error);
    }
  };

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Share link</h3>
      <div className="flex flex-wrap gap-2">
        <Select
          aria-label="Role for people with the link"
          value={role}
          onChange={(e) => {
            setRole(e.target.value as typeof role);
            setLink(null);
          }}
        >
          <option value="editor">Can edit</option>
          <option value="commenter">Can comment</option>
          <option value="viewer">Can view</option>
        </Select>
        <Button size="lg" onClick={() => void create()} disabled={busy}>
          {busy ? <LoaderCircle className="animate-spin" /> : <Copy />} Create link
        </Button>
        <Button size="lg" variant="ghost" onClick={() => void revoke()}>
          Turn off all links
        </Button>
      </div>
      {link && (
        <Input readOnly aria-label="Share link" value={link} onFocus={(e) => e.target.select()} />
      )}
      <p className="text-xs text-muted-foreground">
        Works for 30 days. People sign in or continue as a guest.
      </p>
    </section>
  );
}

function Members({ open, isOwner }: { open: boolean; isOwner: boolean }) {
  const { info, me } = useBoard();
  const path = `/api/boards/${info.board.id}/members`;
  const { data, loading, reload } = useApi<{ members: MemberView[] }>(open ? path : null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("editor");

  const change = async (work: Promise<unknown>, done: string) => {
    try {
      await work;
      toast(done);
    } catch (error) {
      toastError(error);
    }
    reload();
  };
  const add = (event: FormEvent) => {
    event.preventDefault();
    void change(
      api("POST", path, { email, role }).then(() => setEmail("")),
      "Added to the board",
    );
  };

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">People</h3>
      {isOwner && (
        <form onSubmit={add} className="flex gap-2">
          <Input
            type="email"
            required
            placeholder="name@company.com"
            aria-label="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <RoleSelect label="Role" value={role} onChange={setRole} />
          <Button type="submit" size="lg">
            Add
          </Button>
        </form>
      )}
      {loading && <div className="h-10 animate-pulse rounded-lg bg-muted" />}
      <ul className="divide-y">
        {data?.members.map((m) => (
          <li key={m.userId} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {m.name}{" "}
                {m.userId === me.id && (
                  <span className="font-normal text-muted-foreground">(you)</span>
                )}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {m.email.endsWith(".invalid") ? "Guest" : m.email}
                {m.inherited && " · from the workspace"}
              </p>
            </div>
            {isOwner && m.userId !== me.id ? (
              <>
                <RoleSelect
                  label={`Role of ${m.name}`}
                  value={m.role}
                  onChange={(next) =>
                    void change(
                      api("PATCH", `${path}/${m.userId}`, { role: next }),
                      `${m.name} is now ${next}`,
                    )
                  }
                />
                {!m.inherited && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${m.name}`}
                    onClick={() =>
                      void change(api("DELETE", `${path}/${m.userId}`), `${m.name} was removed`)
                    }
                  >
                    <Trash2 />
                  </Button>
                )}
              </>
            ) : (
              <span className="text-xs text-muted-foreground capitalize">{m.role}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function RoleSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Role;
  onChange: (role: Role) => void;
}) {
  return (
    <Select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as Role)}
      className="capitalize"
    >
      {ROLES.map((r) => (
        <option key={r} value={r}>
          {r}
        </option>
      ))}
    </Select>
  );
}
