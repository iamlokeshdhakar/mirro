import { cn } from "@/lib/utils";

/** Two notes, one the reflection of the other: the same board on two screens. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-6", className)} aria-hidden="true">
      <path
        d="M3 5.5A1.5 1.5 0 0 1 4.5 4H10a1 1 0 0 1 1 1v14.2a.8.8 0 0 1-1.37.56L3.44 13.5A1.5 1.5 0 0 1 3 12.44Z"
        className="fill-primary"
      />
      <path
        d="M21 5.5A1.5 1.5 0 0 0 19.5 4H14a1 1 0 0 0-1 1v14.2a.8.8 0 0 0 1.37.56l6.19-6.26a1.5 1.5 0 0 0 .44-1.06Z"
        fill="#F5B83D"
      />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <LogoMark />
      Mirro
    </span>
  );
}
