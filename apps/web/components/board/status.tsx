"use client";

import { Cloud, CloudOff, CloudUpload, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { useConnection } from "./board-context";

/** Says plainly whether other people can see what you just did. */
export function SyncStatus() {
  const network = useConnection((s) => s.network);
  const synced = useConnection((s) => s.synced);
  const status =
    network === "offline"
      ? {
          label: "Offline",
          detail: "Your changes are kept on this device",
          icon: CloudOff,
          tone: "bg-amber-100 text-amber-900",
        }
      : network === "reconnecting"
        ? {
            label: "Reconnecting",
            detail: "Your changes are kept on this device",
            icon: LoaderCircle,
            tone: "bg-amber-100 text-amber-900",
            spin: true,
          }
        : network === "connecting"
          ? {
              label: "Connecting",
              detail: "",
              icon: LoaderCircle,
              tone: "text-muted-foreground",
              spin: true,
            }
          : synced
            ? {
                label: "Synced",
                detail: "Connected. Everyone sees your changes",
                icon: Cloud,
                tone: "text-muted-foreground",
              }
            : {
                label: "Saving",
                detail: "Connected",
                icon: CloudUpload,
                tone: "text-muted-foreground",
              };
  const Icon = status.icon;
  return (
    <span
      role="status"
      data-testid="sync-status"
      title={status.detail}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full px-2 text-xs font-medium",
        status.tone,
      )}
    >
      <Icon className={cn("size-3.5", "spin" in status && "animate-spin")} aria-hidden="true" />
      {status.label}
    </span>
  );
}
