import { z } from "zod";
import { roleSchema } from "./roles.ts";
import type { Role } from "./roles.ts";

export const registerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.email().max(200).toLowerCase(),
  password: z.string().min(8, "Use at least 8 characters").max(200),
});
export const loginSchema = z.object({
  email: z.email().toLowerCase(),
  password: z.string().min(1).max(200),
});

export const nameSchema = z.object({ name: z.string().trim().min(1).max(80) });
export const createBoardSchema = z.object({
  workspaceId: z.uuid(),
  title: z.string().trim().min(1).max(120).default("Untitled board"),
});
export const updateBoardSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => v.title !== undefined || v.archived !== undefined, {
    message: "Nothing to update",
  });

export const addMemberSchema = z.object({ email: z.email().toLowerCase(), role: roleSchema });
export const changeRoleSchema = z.object({ role: roleSchema });
/** A link can't make someone an owner: ownership is only ever given to a named person. */
export const createInviteSchema = z.object({ role: z.enum(["editor", "commenter", "viewer"]) });

export interface UserView {
  id: string;
  name: string;
  email: string;
  isGuest: boolean;
}
export interface WorkspaceView {
  id: string;
  name: string;
  role: Role;
}
export interface BoardView {
  id: string;
  workspaceId: string;
  workspaceName: string;
  title: string;
  role: Role;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}
export interface MemberView {
  userId: string;
  name: string;
  email: string;
  role: Role;
  /** True when the role comes from the workspace, not from this board. */
  inherited: boolean;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}
