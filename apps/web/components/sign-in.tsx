"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { api, messageOf } from "@/lib/api";
import { safeNext } from "@/lib/session";

export function SignIn() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [mode, setMode] = useState<"login" | "register">(
    params.get("mode") === "register" ? "register" : "login",
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const enter = async (
    path: string,
    body: unknown,
    target: (result: { boardId?: string }) => string,
  ) => {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ boardId?: string }>("POST", path, body);
      // Invitations carry their token after the #, which Next's router keeps.
      router.push(target(result) + (next.startsWith("/invite") ? location.hash : ""));
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { name, email, password } = Object.fromEntries(new FormData(event.currentTarget));
    void enter(
      `/api/auth/${mode}`,
      mode === "register" ? { name, email, password } : { email, password },
      () => next,
    );
  };
  const guest = () =>
    // A guest gets a sample board, unless they were on their way to another page.
    void enter("/api/auth/guest", {}, ({ boardId }) =>
      next === "/dashboard" ? `/board/${boardId}` : next,
    );

  const registering = mode === "register";
  return (
    <main className="grid flex-1 place-items-center p-6">
      <div className="w-full max-w-sm space-y-6">
        <Link href="/" className="inline-block">
          <Logo className="text-lg" />
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">
          {registering ? "Create your account" : "Sign in"}
        </h1>
        {error && (
          <p
            role="alert"
            className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        )}
        <form onSubmit={submit} className="space-y-4">
          {registering && (
            <Field label="Name" name="name" autoComplete="name" required maxLength={80} />
          )}
          <Field label="Email" name="email" type="email" autoComplete="email" required />
          <Field
            label="Password"
            name="password"
            type="password"
            autoComplete={registering ? "new-password" : "current-password"}
            required
            {...(registering ? { minLength: 8, hint: "At least 8 characters" } : {})}
          />
          <Button type="submit" size="lg" className="h-10 w-full" disabled={busy}>
            {registering ? "Create account" : "Sign in"}
          </Button>
        </form>
        <div className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
          or
        </div>
        <Button variant="outline" size="lg" className="h-10 w-full" disabled={busy} onClick={guest}>
          Continue as a guest
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          {registering ? "Already have an account?" : "New to Mirro?"}{" "}
          <button
            type="button"
            className="font-medium text-primary hover:underline"
            onClick={() => {
              setMode(registering ? "login" : "register");
              setError(null);
            }}
          >
            {registering ? "Sign in" : "Create an account"}
          </button>
        </p>
      </div>
    </main>
  );
}
