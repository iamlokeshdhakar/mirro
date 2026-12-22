"use client";

import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { X } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

// Thin styling around Base UI, which brings the focus handling, keyboard support and ARIA roles.

export function Hint({
  label,
  keys,
  side = "bottom",
  children,
}: {
  label: string;
  keys?: string;
  side?: "top" | "right" | "bottom" | "left";
  children: ReactElement<Record<string, unknown>>;
}) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} delay={350} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={8} className="z-50">
          <BaseTooltip.Popup className="flex items-center gap-2 rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-sm">
            {label}
            {keys && <kbd className="font-mono text-[10px] opacity-70">{keys}</kbd>}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}

/** A button that shows only an icon. The label is what screen readers and the tooltip say. */
export function IconButton({
  label,
  keys,
  side,
  active,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "size" | "variant"> & {
  label: string;
  keys?: string;
  side?: ComponentProps<typeof Hint>["side"];
  active?: boolean;
}) {
  return (
    <Hint label={label} {...(keys ? { keys } : {})} {...(side ? { side } : {})}>
      <Button
        variant="ghost"
        size="icon-lg"
        aria-label={label}
        {...(active === undefined ? {} : { "aria-pressed": active })}
        className={cn(
          "text-foreground/75",
          active &&
            "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground",
          className,
        )}
        {...props}
      />
    </Hint>
  );
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-40 bg-foreground/25 transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <BaseDialog.Popup
          className={cn(
            "fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border bg-popover p-5 shadow-xl transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0",
            wide ? "max-w-xl" : "max-w-md",
          )}
        >
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <BaseDialog.Title className="text-base font-semibold">{title}</BaseDialog.Title>
              {description && (
                <BaseDialog.Description className="mt-1 text-sm text-muted-foreground">
                  {description}
                </BaseDialog.Description>
              )}
            </div>
            <BaseDialog.Close render={<Button variant="ghost" size="icon-sm" aria-label="Close" />}>
              <X />
            </BaseDialog.Close>
          </div>
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

/** Asks before something that can't be taken back. */
export function ConfirmDialog({
  action,
  busy,
  onConfirm,
  ...props
}: Omit<ComponentProps<typeof Dialog>, "children"> & {
  action: string;
  busy?: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog {...props}>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => props.onOpenChange(false)}>
          Cancel
        </Button>
        <Button variant="destructive" disabled={busy} onClick={onConfirm}>
          {action}
        </Button>
      </div>
    </Dialog>
  );
}

const itemClass =
  "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none data-disabled:opacity-45 data-highlighted:bg-muted [&_svg]:size-4 [&_svg]:text-muted-foreground";
export const menuPopupClass =
  "z-50 min-w-44 rounded-lg border bg-popover p-1 shadow-lg outline-none";

export function Menu({
  trigger,
  children,
  align = "end",
}: {
  trigger: ReactElement<Record<string, unknown>>;
  children: ReactNode;
  align?: "start" | "center" | "end";
}) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner sideOffset={6} align={align} className="z-50">
          <BaseMenu.Popup className={menuPopupClass}>{children}</BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export function MenuItem({
  destructive,
  keys,
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof BaseMenu.Item>, "className"> & {
  destructive?: boolean;
  keys?: string;
  className?: string;
}) {
  return (
    <BaseMenu.Item
      className={cn(
        itemClass,
        destructive && "text-destructive [&_svg]:text-destructive",
        className,
      )}
      {...props}
    >
      {children}
      {keys && (
        <kbd className="ml-auto pl-4 font-mono text-[11px] text-muted-foreground">{keys}</kbd>
      )}
    </BaseMenu.Item>
  );
}
export const MenuSeparator = () => <BaseMenu.Separator className="my-1 h-px bg-border" />;
