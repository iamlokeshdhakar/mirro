"use client";

import type { MemberView, Role, UserView, WorkspaceView } from "@mirro/schemas";
import { Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { RoleSelect } from "@/components/board/share-dialog";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Dialog } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { toast, toastError } from "@/lib/toast";
import { useApi } from "@/lib/use-api";

function NameForm({
  label,
  initial,
  action,
  onSubmit,
}: {
  label: string;
  initial?: string;
  action: string;
  onSubmit: (name: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    try {
      await onSubmit(String(new FormData(event.currentTarget).get("name")));
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="flex items-end gap-2">
      <div className="flex-1">
        <Field label={label} name="name" required maxLength={80} defaultValue={initial} />
      </div>
      <Button type="submit" size="lg" className="h-9" disabled={busy}>
        {action}
      </Button>
    </form>
  );
}

export function ProfileDialog({
  user,
  onClose,
  onSaved,
}: {
  user: UserView;
  onClose: () => void;
  onSaved: () => void;
}) {
  const save = async (name: string) => {
    await api("PATCH", "/api/auth/me", { name });
    toast("Saved");
    onSaved();
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title="Profile"
      description={
        user.isGuest
          ? "You are using a guest account. It lasts as long as this browser stays signed in."
          : user.email
      }
    >
      <NameForm label="Name" initial={user.name} action="Save" onSubmit={save} />
    </Dialog>
  );
}

export function NewWorkspaceDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (workspace: WorkspaceView) => void;
}) {
  const create = async (name: string) => {
    const { workspace } = await api<{ workspace: WorkspaceView }>("POST", "/api/workspaces", {
      name,
    });
    onCreated(workspace);
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title="New workspace"
      description="A workspace groups boards and the people who can open them."
    >
      <NameForm label="Name" action="Create" onSubmit={create} />
    </Dialog>
  );
}

export function WorkspaceSettings({
  me,
  workspace,
  onClose,
  onChange,
}: {
  me: UserView;
  workspace: WorkspaceView;
  onClose: () => void;
  onChange: () => void;
}) {
  const path = `/api/workspaces/${workspace.id}`;
  const { data, reload } = useApi<{ members: MemberView[] }>(`${path}/members`);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("editor");
  const isOwner = workspace.role === "owner";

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
      api("POST", `${path}/members`, { email, role }).then(() => setEmail("")),
      "Added to the workspace",
    );
  };

  return (
    <Dialog
      open
      onOpenChange={onClose}
      wide
      title="Workspace settings"
      description={
        isOwner
          ? "A role here applies to every board in the workspace, unless a board sets its own."
          : "Only an owner can change these settings."
      }
    >
      <div className="space-y-6">
        {isOwner && (
          <NameForm
            label="Name"
            initial={workspace.name}
            action="Save"
            onSubmit={async (name) => {
              await api("PATCH", path, { name });
              toast("Saved");
              onChange();
            }}
          />
        )}
        <section className="space-y-3">
          <h3 className="text-sm font-medium">Members</h3>
          {isOwner && (
            <form onSubmit={add} className="flex gap-2">
              <Input
                type="email"
                required
                aria-label="Email"
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <RoleSelect label="Role" value={role} onChange={setRole} />
              <Button type="submit" size="lg" className="h-9">
                Add
              </Button>
            </form>
          )}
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
                  </p>
                </div>
                {isOwner && m.userId !== me.id ? (
                  <>
                    <RoleSelect
                      label={`Role of ${m.name}`}
                      value={m.role}
                      onChange={(next) =>
                        void change(
                          api("PATCH", `${path}/members/${m.userId}`, { role: next }),
                          `${m.name} is now ${next}`,
                        )
                      }
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${m.name}`}
                      onClick={() =>
                        void change(
                          api("DELETE", `${path}/members/${m.userId}`),
                          `${m.name} was removed`,
                        )
                      }
                    >
                      <Trash2 />
                    </Button>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground capitalize">{m.role}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
