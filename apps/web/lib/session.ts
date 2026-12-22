"use client";

import type { UserView } from "@mirro/schemas";
import { api } from "./api";

export const signOut = () => api("POST", "/api/auth/logout");

export async function currentUser(): Promise<UserView> {
  return (await api<{ user: UserView }>("GET", "/api/auth/me")).user;
}

/** Only paths on this site, so a link to the sign-in page can't lead somewhere else afterwards. */
export function safeNext(value: string | null): string {
  return value && /^\/(?![/\\])/.test(value) ? value : "/dashboard";
}
