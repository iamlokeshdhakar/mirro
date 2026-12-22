import { z } from "zod";

export const ROLES = ["owner", "editor", "commenter", "viewer"] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

/** Everything a role can be asked to do on a board. */
export type BoardAction =
  "board:read" | "board:comment" | "board:edit" | "board:use-ai" | "board:manage"; // members, share links, archive, delete

/**
 * The one permission table. The API, the realtime service and the UI all read it,
 * so a rule can't be changed in one place and forgotten in another.
 */
const PERMISSIONS: Record<Role, readonly BoardAction[]> = {
  owner: ["board:read", "board:comment", "board:edit", "board:use-ai", "board:manage"],
  editor: ["board:read", "board:comment", "board:edit", "board:use-ai"],
  commenter: ["board:read", "board:comment"],
  viewer: ["board:read"],
};

export function can(role: Role, action: BoardAction): boolean {
  return PERMISSIONS[role].includes(action);
}
