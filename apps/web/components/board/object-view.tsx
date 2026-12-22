"use client";

import { connectorPoints } from "@mirro/crdt";
import type { BoardObject } from "@mirro/schemas";
import { MessageSquare } from "lucide-react";
import { memo, useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent } from "react";
import { styleOf } from "@/lib/board/palette";
import { useUi } from "@/lib/board/ui-store";
import { shiftCaret } from "@/lib/board/view";
import { cn } from "@/lib/utils";
import { useBoard, useComments, useObject } from "./board-context";

/** Subscribes to its own object only, so a change to one note doesn't render the others. */
export const ObjectView = memo(function ObjectView({ id }: { id: string }) {
  const object = useObject(id);
  const editing = useUi((s) => s.editing === id);
  if (!object) return null;
  if (object.type === "connector") return <ConnectorView object={object} editing={editing} />;
  return <BoxView object={object} editing={editing} />;
});

function BoxView({ object, editing }: { object: BoardObject; editing: boolean }) {
  const style = styleOf(object);
  const { id, type } = object;
  const border =
    style.strokeWidth > 0
      ? `${style.strokeWidth}px ${style.strokeStyle} ${style.stroke}`
      : undefined;

  return (
    <div
      data-object-id={id}
      data-type={type}
      className={cn(
        "absolute top-0 left-0",
        type === "sticky" &&
          "rounded-[3px] shadow-[0_1px_2px_rgb(28_43_45/0.12),0_6px_14px_-6px_rgb(28_43_45/0.28)]",
        type === "rect" && "rounded-lg",
        type === "ellipse" && "rounded-[50%]",
        type === "frame" && "rounded-xl",
      )}
      style={{
        transform: `translate(${object.x}px, ${object.y}px)`,
        width: object.w,
        height: object.h,
        background:
          type === "text"
            ? undefined
            : type === "frame"
              ? `color-mix(in srgb, ${style.fill} 65%, transparent)`
              : style.fill,
        border,
      }}
    >
      {type === "frame" ? (
        <FrameTitle object={object} editing={editing} />
      ) : (
        <TextContent object={object} editing={editing} />
      )}
      <CommentBadge objectId={id} />
    </div>
  );
}

function CommentBadge({ objectId }: { objectId: string }) {
  const count = useComments().filter((c) => c.objectId === objectId && !c.resolved).length;
  if (count === 0) return null;
  return (
    <button
      type="button"
      aria-label={`${count} open comments`}
      className="absolute -top-3 -right-3 flex h-6 items-center gap-1 rounded-full bg-primary px-2 text-xs font-medium text-primary-foreground shadow"
      onClick={() => useUi.setState({ panel: "comments", selection: [objectId] })}
    >
      <MessageSquare className="size-3" /> {count}
    </button>
  );
}

function textStyle(object: BoardObject): CSSProperties {
  const style = styleOf(object);
  return {
    color: style.textColor,
    fontSize: style.fontSize,
    fontWeight: style.bold ? 650 : 450,
    textAlign: style.textAlign,
    lineHeight: 1.3,
  };
}

const SMALLEST_NOTE_TEXT = 9;

function TextContent({ object, editing }: { object: BoardObject; editing: boolean }) {
  const { controller } = useBoard();
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const { id, type, text, w, h } = object;
  const style = textStyle(object);
  const fontSize = Number(style.fontSize);
  const shrinks = type === "sticky" && object.style.fontSize === undefined;

  // A note's text gets smaller until it fits, unless somebody chose a size. This is measured
  // and applied to the element directly, and never stored: it depends on the reader's fonts.
  useLayoutEffect(() => {
    const outer = box.current;
    const inner = content.current;
    if (!outer || !inner) return;
    let size = fontSize;
    outer.style.fontSize = `${size}px`;
    if (!shrinks) return;
    while (size > SMALLEST_NOTE_TEXT && inner.scrollHeight > outer.clientHeight) {
      size -= 1;
      outer.style.fontSize = `${size}px`;
    }
  }, [text, w, h, shrinks, fontSize, editing]);

  // A text block grows with its content. Only the person typing writes the new height.
  useLayoutEffect(() => {
    if (type !== "text" || !editing || !content.current) return;
    const needed = Math.ceil(content.current.scrollHeight);
    if (Math.abs(needed - h) > 1) controller.setSize(id, { h: Math.max(20, needed) });
  }, [type, editing, text, w, h, id, controller]);

  return (
    <div
      ref={box}
      style={style}
      className={cn(
        "flex h-full w-full overflow-hidden",
        type === "sticky" && "p-3.5",
        (type === "rect" || type === "ellipse") && "items-center px-4",
        type === "sticky" && style.textAlign === "center" && "items-center",
      )}
    >
      <div ref={content} className="w-full">
        {editing ? (
          <TextEditor object={object} />
        ) : (
          <div className="break-words whitespace-pre-wrap select-none">
            {text || (type === "text" && <span className="opacity-40">Text</span>)}
          </div>
        )}
      </div>
    </div>
  );
}

function FrameTitle({ object, editing }: { object: BoardObject; editing: boolean }) {
  return (
    <div
      className={cn(
        "absolute -top-7 left-0 max-w-full truncate text-sm font-medium",
        !editing && "select-none",
      )}
      style={{ color: styleOf(object).textColor }}
    >
      {editing ? <TextEditor object={object} singleLine /> : object.text || "Frame"}
    </div>
  );
}

/**
 * Types straight into the shared document. The field always shows the document's text, so
 * other people's letters appear while typing.
 */
function TextEditor({ object, singleLine = false }: { object: BoardObject; singleLine?: boolean }) {
  const { controller } = useBoard();
  const field = useRef<HTMLTextAreaElement>(null);
  const { id, text } = object;
  /** What this field last showed, and where its cursor was. */
  const last = useRef({ text, start: text.length, end: text.length });

  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, []);

  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "0";
    element.style.height = `${element.scrollHeight}px`;
    if (last.current.text === text) return;
    // Someone else changed the text. React has put the cursor at the end, so restore it.
    const { text: before, start, end } = last.current;
    element.setSelectionRange(shiftCaret(before, text, start), shiftCaret(before, text, end));
    last.current = { text, start: element.selectionStart, end: element.selectionEnd };
  }, [text]);

  const remember = () => {
    const element = field.current;
    if (element)
      last.current = {
        text: element.value,
        start: element.selectionStart,
        end: element.selectionEnd,
      };
  };

  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation(); // letters typed here are not tool shortcuts
    const command = event.metaKey || event.ctrlKey;
    if (event.key === "Escape" || (event.key === "Enter" && (singleLine || command))) {
      event.preventDefault();
      useUi.setState({ editing: null });
    } else if (command && event.key.toLowerCase() === "z") {
      event.preventDefault(); // the browser's own undo doesn't know about the document
      if (event.shiftKey) controller.redo();
      else controller.undo();
    }
  };

  return (
    <textarea
      ref={field}
      data-editor
      aria-label="Text"
      rows={1}
      maxLength={10_000}
      value={text}
      spellCheck={false}
      className="block w-full resize-none overflow-hidden bg-transparent p-0 break-words outline-none"
      style={{ font: "inherit", lineHeight: "inherit", textAlign: "inherit", color: "inherit" }}
      onChange={(event) => {
        remember();
        controller.setText(
          id,
          singleLine ? event.target.value.replace(/\n/g, " ") : event.target.value,
        );
      }}
      onSelect={remember}
      onKeyDown={onKeyDown}
      onBlur={() => useUi.getState().editing === id && useUi.setState({ editing: null })}
    />
  );
}

function ConnectorView({ object, editing }: { object: BoardObject; editing: boolean }) {
  const source = useObject(object.metadata.sourceId);
  const target = useObject(object.metadata.targetId);
  const selected = useUi((s) => s.selection.includes(object.id));
  const style = styleOf(object);
  const points = connectorPoints(object, source, target);
  const path = points.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" ");
  // A straight line has no corners, so it is cut in halves to tell its start from its end.
  const corners = points.length === 2 ? [points[0]!, middleOf(points), points[1]!] : points;
  const label = middleOf(
    { start: corners.slice(0, 2), middle: points, end: corners.slice(-2) }[style.labelAt],
  );
  const dash = {
    solid: undefined,
    dashed: `${style.strokeWidth * 4} ${style.strokeWidth * 3}`,
    dotted: `0 ${style.strokeWidth * 2.5}`,
  }[style.strokeStyle];

  return (
    <div
      data-object-id={object.id}
      data-type="connector"
      className="pointer-events-none absolute top-0 left-0"
    >
      <svg className="absolute top-0 left-0 size-px overflow-visible">
        {/* A wide invisible line makes a thin one easy to hit. */}
        <path
          d={path}
          fill="none"
          stroke="transparent"
          strokeWidth={16}
          className="pointer-events-auto"
          style={{ pointerEvents: "stroke" }}
        />
        {selected && (
          <path
            d={path}
            fill="none"
            stroke="var(--ring)"
            strokeOpacity={0.35}
            strokeWidth={style.strokeWidth + 6}
          />
        )}
        <path
          d={path}
          fill="none"
          stroke={style.stroke}
          strokeWidth={style.strokeWidth}
          strokeDasharray={dash}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {style.arrow !== "none" && (
          <ArrowHead
            from={points.at(-2)!}
            to={points.at(-1)!}
            color={style.stroke}
            width={style.strokeWidth}
          />
        )}
        {style.arrow === "both" && (
          <ArrowHead
            from={points[1]!}
            to={points[0]!}
            color={style.stroke}
            width={style.strokeWidth}
          />
        )}
      </svg>
      {(object.text || editing) && (
        <div
          className="pointer-events-auto absolute w-max max-w-60 min-w-10 -translate-x-1/2 -translate-y-1/2 rounded bg-canvas px-1.5 py-0.5"
          style={{ left: label.x, top: label.y, ...textStyle(object) }}
        >
          {editing ? <TextEditor object={object} singleLine /> : object.text}
        </div>
      )}
    </div>
  );
}

interface Point {
  x: number;
  y: number;
}

function ArrowHead({
  from,
  to,
  color,
  width,
}: {
  from: Point;
  to: Point;
  color: string;
  width: number;
}) {
  const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  const size = 6 + width * 2;
  return (
    <path
      d={`M0 0 L${-size} ${size * 0.5} L${-size} ${-size * 0.5} Z`}
      fill={color}
      transform={`translate(${to.x} ${to.y}) rotate(${angle})`}
    />
  );
}

/** Halfway along the line, measured by length, so a label sits on the line. */
function middleOf(points: Point[]): Point {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
  let rest = lengths.reduce((a, b) => a + b, 0) / 2;
  for (const [i, length] of lengths.entries()) {
    if (rest <= length && length > 0) {
      const [a, b] = [points[i]!, points[i + 1]!];
      return { x: a.x + ((b.x - a.x) * rest) / length, y: a.y + ((b.y - a.y) * rest) / length };
    }
    rest -= length;
  }
  return points[0]!;
}
