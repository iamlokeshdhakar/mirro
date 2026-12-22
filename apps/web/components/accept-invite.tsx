"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Notice } from "@/components/board/board-loader";
import { api, ApiError, messageOf } from "@/lib/api";

/** /invite#<token>. Without a session it goes to the sign-in page and comes back. */
export function AcceptInvite() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const token = location.hash.slice(1);
    api<{ boardId: string }>("POST", "/api/invites/accept", { token: token || "missing" }).then(
      ({ boardId }) => router.replace(`/board/${boardId}`),
      (e: unknown) => {
        if (e instanceof ApiError && e.status === 401)
          router.replace(`/login?next=/invite#${token}`);
        else setError(messageOf(e));
      },
    );
  }, [router]);
  return error ? (
    <Notice title="This invitation doesn't work" text={error} />
  ) : (
    <Notice title="Opening the board" />
  );
}
