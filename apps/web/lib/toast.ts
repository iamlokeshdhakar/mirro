import { create } from "zustand";
import { messageOf } from "./api";

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "error";
}
interface ToastState {
  toasts: Toast[];
  dismiss: (id: number) => void;
}

export const useToasts = create<ToastState>((set) => ({
  toasts: [],
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

let nextId = 1;
export function toast(text: string, tone: Toast["tone"] = "info") {
  const id = nextId++;
  useToasts.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone }] }));
  setTimeout(() => useToasts.getState().dismiss(id), tone === "error" ? 7_000 : 3_500);
}
export const toastError = (error: unknown) => toast(messageOf(error), "error");
