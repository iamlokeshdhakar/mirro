"use client";

import { boundsOf } from "@mirro/crdt";
import type { BoardObject, ObjectStyle } from "@mirro/schemas";
import {
  AlignCenter,
  AlignCenterVertical,
  AlignLeft,
  AlignRight,
  AlignStartVertical,
  AlignStartHorizontal,
  ArrowRight,
  Bold,
  CopyPlus,
  CornerDownRight,
  Minus,
  MoveHorizontal,
  Slash,
  Trash2,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import { IconButton } from "@/components/ui/overlay";
import { FILL_COLORS, INK_COLORS, NOTE_COLORS, styleOf } from "@/lib/board/palette";
import { useUi } from "@/lib/board/ui-store";
import { toScreen } from "@/lib/board/view";
import { cn } from "@/lib/utils";
import { useBoard, useCanEdit, useObjects } from "./board-context";

const FONT_SIZES = [12, 14, 16, 20, 24, 32, 48, 64, 96];

/** The bar above the selection. It offers only what every selected object has. */
export function Properties() {
  const { controller, connection } = useBoard();
  const canEdit = useCanEdit();
  useObjects();
  const selection = useUi((s) => s.selection);
  const camera = useUi((s) => s.camera);
  const size = useUi((s) => s.size);
  // With a drawing tool in hand, the bar would only cover the place to draw.
  const busy = useUi(
    (s) =>
      (s.tool !== "select" && s.tool !== "pan") ||
      Object.keys(s.dragged).length > 0 ||
      s.marquee !== null ||
      s.drawing !== null,
  );
  const selected = selection.map((id) => connection.store.get(id)).filter((o) => o !== undefined);
  const bounds = boundsOf(selected.map((o) => rectOnScreen(o, connection.store.get)));
  if (!canEdit || busy || !bounds) return null;

  const types = new Set(selected.map((o) => o.type));
  const all = (...allowed: BoardObject["type"][]) => [...types].every((t) => allowed.includes(t));
  const style = styleOf(selected[0]!);
  const set = (next: ObjectStyle) => controller.setStyle(next);

  const top = toScreen(camera, bounds);
  const middle = top.x + (bounds.w * camera.zoom) / 2;
  const above = top.y - 60;
  const below = top.y + bounds.h * camera.zoom + 14;
  // Above the selection if there is room, else below it, and always inside the window.
  const y = Math.max(64, Math.min(size.height - 120, above > 64 ? above : below));

  return (
    <div
      role="toolbar"
      aria-label="Selection"
      className="absolute z-10 flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-xl border bg-card p-1 shadow-md"
      style={{ left: `clamp(min(50%, 19rem), ${middle}px, max(50%, calc(100% - 15rem)))`, top: y }}
    >
      {all("sticky") && (
        <Swatches
          label="Note color"
          colors={NOTE_COLORS}
          value={style.fill}
          onPick={(fill) => set({ fill })}
        />
      )}
      {all("rect", "ellipse", "frame") && (
        <>
          <Swatches
            label="Fill"
            colors={FILL_COLORS}
            value={style.fill}
            onPick={(fill) => set({ fill })}
          />
          <Swatches
            label="Border"
            outline
            colors={INK_COLORS}
            value={style.stroke}
            onPick={(stroke) => set({ stroke })}
          >
            <LineOptions style={style} set={set} />
          </Swatches>
        </>
      )}
      {all("connector") && (
        <>
          <Swatches
            label="Line"
            outline
            colors={INK_COLORS}
            value={style.stroke}
            onPick={(stroke) => set({ stroke })}
          >
            <LineOptions style={style} set={set} />
          </Swatches>
          <IconButton
            label="Straight"
            active={style.route === "straight"}
            onClick={() => set({ route: "straight" })}
          >
            <Slash />
          </IconButton>
          <IconButton
            label="Elbow"
            active={style.route === "elbow"}
            onClick={() => set({ route: "elbow" })}
          >
            <CornerDownRight />
          </IconButton>
          <Divider />
          <IconButton
            label="No arrow"
            active={style.arrow === "none"}
            onClick={() => set({ arrow: "none" })}
          >
            <Minus />
          </IconButton>
          <IconButton
            label="Arrow at the end"
            active={style.arrow === "end"}
            onClick={() => set({ arrow: "end" })}
          >
            <ArrowRight />
          </IconButton>
          <IconButton
            label="Arrows at both ends"
            active={style.arrow === "both"}
            onClick={() => set({ arrow: "both" })}
          >
            <MoveHorizontal />
          </IconButton>
        </>
      )}
      {!types.has("connector") && !types.has("frame") && (
        <>
          {all("sticky") || all("rect", "ellipse") ? <Divider /> : null}
          <Swatches
            label="Text color"
            letter
            colors={INK_COLORS}
            value={style.textColor}
            onPick={(textColor) => set({ textColor })}
          />
          <select
            aria-label="Font size"
            className="h-9 rounded-lg bg-transparent px-1 text-sm hover:bg-muted"
            value={style.fontSize}
            onChange={(e) => set({ fontSize: Number(e.target.value) })}
          >
            {[...new Set([...FONT_SIZES, style.fontSize])]
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n}>{n}</option>
              ))}
          </select>
          <IconButton label="Bold" active={style.bold} onClick={() => set({ bold: !style.bold })}>
            <Bold />
          </IconButton>
          <IconButton
            label="Align text left"
            active={style.textAlign === "left"}
            onClick={() => set({ textAlign: "left" })}
          >
            <AlignLeft />
          </IconButton>
          <IconButton
            label="Center text"
            active={style.textAlign === "center"}
            onClick={() => set({ textAlign: "center" })}
          >
            <AlignCenter />
          </IconButton>
          <IconButton
            label="Align text right"
            active={style.textAlign === "right"}
            onClick={() => set({ textAlign: "right" })}
          >
            <AlignRight />
          </IconButton>
        </>
      )}
      {selected.length > 1 && !types.has("connector") && (
        <>
          <Divider />
          <IconButton label="Align left edges" onClick={() => controller.align("left")}>
            <AlignStartVertical />
          </IconButton>
          <IconButton label="Align centers" onClick={() => controller.align("center")}>
            <AlignCenterVertical />
          </IconButton>
          <IconButton label="Align top edges" onClick={() => controller.align("top")}>
            <AlignStartHorizontal />
          </IconButton>
        </>
      )}
      {selected.length === 1 && !types.has("connector") && (
        <Dimensions key={selected[0]!.id} object={selected[0]!} />
      )}
      <Divider />
      <IconButton label="Duplicate" keys="Ctrl D" onClick={() => controller.duplicate()}>
        <CopyPlus />
      </IconButton>
      <IconButton label="Delete" keys="Del" onClick={() => controller.deleteSelection()}>
        <Trash2 />
      </IconButton>
    </div>
  );
}

/** A connector's own box can be out of date, so its ends' objects say where it is. */
function rectOnScreen(
  o: BoardObject,
  get: (id: string | null | undefined) => BoardObject | undefined,
) {
  if (o.type !== "connector") return o;
  const ends = [get(o.metadata.sourceId), get(o.metadata.targetId)].filter((e) => e !== undefined);
  return ends.length === 2 ? boundsOf(ends)! : o;
}

const Divider = () => <span className="mx-1 h-5 w-px shrink-0 bg-border" />;

function Swatches({
  label,
  colors,
  value,
  onPick,
  outline,
  letter,
  children,
}: {
  label: string;
  colors: readonly { name: string; value: string }[];
  value: string;
  onPick: (value: string) => void;
  outline?: boolean;
  letter?: boolean;
  children?: ReactNode;
}) {
  const none = value === "transparent";
  return (
    <Popover.Root>
      <Popover.Trigger
        render={
          <IconButton label={label}>
            {letter ? (
              <span
                className="border-b-[3px] px-0.5 leading-4 font-semibold"
                style={{ borderColor: value }}
              >
                A
              </span>
            ) : (
              <span
                className="size-5 rounded-full"
                style={
                  outline
                    ? { border: `4px solid ${value}` }
                    : {
                        background: none
                          ? "linear-gradient(135deg,#fff 46%,#b42318 46% 54%,#fff 54%)"
                          : value,
                        border: "1px solid rgb(0 0 0 / 0.2)",
                      }
                }
              />
            )}
          </IconButton>
        }
      />
      <Popover.Portal>
        <Popover.Positioner sideOffset={10} className="z-50">
          <Popover.Popup
            aria-label={label}
            className="rounded-xl border bg-popover p-2.5 shadow-lg outline-none"
          >
            <div className="grid grid-cols-5 gap-1.5">
              {colors.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  aria-label={c.name}
                  aria-pressed={c.value === value}
                  className={cn(
                    "size-7 rounded-md border border-black/15 outline-offset-2",
                    c.value === value && "outline-2 outline-primary",
                  )}
                  style={{
                    background:
                      c.value === "transparent"
                        ? "linear-gradient(135deg,#fff 46%,#b42318 46% 54%,#fff 54%)"
                        : c.value,
                  }}
                  onClick={() => onPick(c.value)}
                />
              ))}
            </div>
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function LineOptions({
  style,
  set,
}: {
  style: Required<ObjectStyle>;
  set: (s: ObjectStyle) => void;
}) {
  return (
    <div className="mt-3 flex items-center justify-between gap-2 border-t pt-2.5 text-xs">
      <select
        aria-label="Line width"
        className="rounded-md border bg-background px-1.5 py-1"
        value={style.strokeWidth}
        onChange={(e) => set({ strokeWidth: Number(e.target.value) })}
      >
        {[...new Set([0, 1, 2, 4, 8, style.strokeWidth])]
          .sort((a, b) => a - b)
          .map((n) => (
            <option key={n} value={n}>
              {n === 0 ? "No line" : `${n} px`}
            </option>
          ))}
      </select>
      <select
        aria-label="Line style"
        className="rounded-md border bg-background px-1.5 py-1"
        value={style.strokeStyle}
        onChange={(e) => set({ strokeStyle: e.target.value as "solid" })}
      >
        <option value="solid">Solid</option>
        <option value="dashed">Dashed</option>
        <option value="dotted">Dotted</option>
      </select>
    </div>
  );
}

function Dimensions({ object }: { object: BoardObject }) {
  return (
    <span className="ml-1 hidden items-center gap-1 text-xs text-muted-foreground lg:flex">
      <NumberInput label="Width" id={object.id} field="w" value={object.w} />×
      <NumberInput label="Height" id={object.id} field="h" value={object.h} />
    </span>
  );
}

function NumberInput({
  label,
  id,
  field,
  value,
}: {
  label: string;
  id: string;
  field: "w" | "h";
  value: number;
}) {
  const { controller } = useBoard();
  const [draft, setDraft] = useState<string | null>(null);
  const apply = () => {
    const n = Math.round(Number(draft));
    if (draft !== null && n >= 20 && n <= 20_000) controller.setSize(id, { [field]: n });
    setDraft(null);
  };
  return (
    <input
      aria-label={label}
      inputMode="numeric"
      className="w-11 rounded-md bg-muted px-1 py-1 text-center text-foreground tabular-nums"
      value={draft ?? Math.round(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={apply}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}
