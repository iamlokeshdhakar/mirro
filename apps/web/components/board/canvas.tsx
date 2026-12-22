"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import { boundsOf, connectorPoints, intersects, withResolvedGeometry } from "@mirro/crdt";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { colorOf } from "@/lib/board/palette";
import type { PointerInput } from "@/lib/board/controller";
import { useUi } from "@/lib/board/ui-store";
import { renderedArea, toScreen, toWorld, type Handle } from "@/lib/board/view";
import { cn } from "@/lib/utils";
import { useBoard, useCanEdit, useObject, useObjects, useParticipants } from "./board-context";
import { ObjectView } from "./object-view";
import { CanvasMenu } from "./canvas-menu";

const GRID = 24;

export function Canvas() {
  const { controller } = useBoard();
  const element = useRef<HTMLDivElement>(null);
  const tool = useUi((s) => s.tool);
  const canEdit = useCanEdit();
  const [spaceHeld, setSpaceHeld] = useState(false);

  useLayoutEffect(() => {
    const node = element.current!;
    const measure = () =>
      useUi.setState({ size: { width: node.clientWidth, height: node.clientHeight } });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);

    // React registers wheel listeners as passive, which can't stop the page from zooming.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = node.getBoundingClientRect();
      const lines = event.deltaMode === 1 ? 16 : 1;
      // Trackpads report a pinch as a wheel event with ctrlKey. A mouse wheel moves in large
      // steps, so those are capped to keep zooming smooth.
      const zooms = event.ctrlKey || event.metaKey;
      const dy = event.deltaY * lines;
      const [dx, down] = event.shiftKey && !event.deltaX ? [dy, 0] : [event.deltaX * lines, dy];
      controller.wheel(
        { x: event.clientX - box.left, y: event.clientY - box.top },
        dx,
        zooms ? Math.max(-25, Math.min(25, dy)) : down,
        zooms,
      );
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      node.removeEventListener("wheel", onWheel);
    };
  }, [controller]);

  // Holding the space bar pans, whatever tool is active.
  useEffect(() => {
    const isTyping = (e: KeyboardEvent) =>
      (e.target as HTMLElement).closest?.("input, textarea, select, button, [role=dialog]");
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || isTyping(e)) return;
      e.preventDefault();
      setSpaceHeld(true);
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setSpaceHeld(false);
    const blur = () => setSpaceHeld(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  const inputOf = (event: PointerEvent): PointerInput => {
    const box = element.current!.getBoundingClientRect();
    // While the pointer is captured, event.target is the canvas. Ask what is really below it.
    const target =
      document.elementFromPoint(event.clientX, event.clientY) ?? (event.target as Element);
    return {
      id: event.pointerId,
      x: event.clientX - box.left,
      y: event.clientY - box.top,
      button: spaceHeld ? 1 : event.button,
      shift: event.shiftKey,
      alt: event.altKey,
      touch: event.pointerType === "touch",
      objectId: target.closest("[data-object-id]")?.getAttribute("data-object-id") ?? null,
      handle:
        (target.closest("[data-handle]")?.getAttribute("data-handle") as Handle | null) ?? null,
    };
  };

  return (
    <CanvasMenu>
      <ContextMenu.Trigger
        ref={element}
        data-testid="canvas"
        role="application"
        aria-label="Whiteboard"
        className={cn(
          "absolute inset-0 touch-none overflow-hidden bg-canvas outline-none",
          spaceHeld || tool === "pan"
            ? "cursor-grab active:cursor-grabbing"
            : tool === "select"
              ? "cursor-default"
              : canEdit
                ? "cursor-crosshair"
                : "",
        )}
        onPointerDown={(event) => {
          const target = event.target as Element;
          if (target.closest("[data-editor], button")) return; // typing in a note, or a button on it
          if (event.button === 2) {
            // A right click acts on what is below it, unless that is already selected.
            const { objectId } = inputOf(event);
            if (!objectId) controller.select([]);
            else if (!useUi.getState().selection.includes(objectId)) controller.select([objectId]);
            return;
          }
          if (event.button === 1) event.preventDefault(); // no autoscroll
          (document.activeElement as HTMLElement | null)?.blur();
          element.current!.setPointerCapture(event.pointerId);
          controller.pointerDown(inputOf(event));
        }}
        onPointerMove={(event) => controller.pointerMove(inputOf(event))}
        onPointerUp={(event) => controller.pointerUp(inputOf(event))}
        onPointerCancel={(event) => controller.pointerCancel(event.pointerId)}
        onPointerLeave={() => controller.pointerLeave()}
        onDoubleClick={(event) => {
          // Handled here and not on the objects: capturing the pointer on the first click makes
          // the canvas the target of this event, wherever it happened.
          const below = document.elementFromPoint(event.clientX, event.clientY);
          if (!canEdit || !below || below.closest("[data-editor], button")) return;
          const objectId = below.closest("[data-object-id]")?.getAttribute("data-object-id");
          if (objectId) return controller.edit(objectId);
          const box = event.currentTarget.getBoundingClientRect();
          const at = { x: event.clientX - box.left, y: event.clientY - box.top };
          controller.createShape("sticky", toWorld(useUi.getState().camera, at));
        }}
      >
        <DotGrid />
        <World>
          <VisibleObjects />
          <Drafts />
        </World>
        <Selection />
        <Marquee />
        <People />
      </ContextMenu.Trigger>
    </CanvasMenu>
  );
}

function DotGrid() {
  const { x, y, zoom } = useUi((s) => s.camera);
  // Doubles the spacing when zoomed out, so the dots never turn into a gray surface.
  let step = GRID * zoom;
  while (step < 16) step *= 2;
  return (
    <div
      className="pointer-events-none absolute inset-0"
      style={{
        backgroundImage: "radial-gradient(circle, var(--canvas-dot) 1px, transparent 1.2px)",
        backgroundSize: `${step}px ${step}px`,
        backgroundPosition: `${-x * zoom - step / 2}px ${-y * zoom - step / 2}px`,
      }}
    />
  );
}

/** One CSS transform moves everything, so panning doesn't touch the objects at all. */
function World({ children }: { children: ReactNode }) {
  const { x, y, zoom } = useUi((s) => s.camera);
  return (
    <div
      className="absolute top-0 left-0 size-0 origin-top-left"
      style={{ transform: `scale(${zoom}) translate(${-x}px, ${-y}px)` }}
    >
      {children}
    </div>
  );
}

/** Only what is on or near the screen becomes part of the page. */
function VisibleObjects() {
  const { store } = useBoard().connection;
  const objects = useObjects();
  // As text, so that an unchanged area doesn't count as a change.
  const area = useUi((s) => JSON.stringify(renderedArea(s.camera, s.size)));
  const held = useUi((s) => s.selection);
  const ids = useMemo(() => {
    const visible = JSON.parse(area) as ReturnType<typeof renderedArea>;
    return objects
      .filter((o) => held.includes(o.id) || intersects(visible, withResolvedGeometry(o, store.get)))
      .map((o) => o.id);
  }, [objects, area, held, store]);
  return ids.map((id) => <ObjectView key={id} id={id} />);
}

/** What is being drawn but isn't an object yet. */
function Drafts() {
  const drawing = useUi((s) => s.drawing);
  const connecting = useUi((s) => s.connecting);
  const zoom = useUi((s) => s.camera.zoom);
  const source = useObject(connecting?.from.id);
  const target = useObject(connecting?.to.id);
  if (drawing) {
    const { x, y, w, h } = drawing.rect;
    return (
      <div
        className={cn(
          "absolute top-0 left-0 bg-primary/10",
          drawing.type === "ellipse" && "rounded-[50%]",
        )}
        style={{
          transform: `translate(${x}px, ${y}px)`,
          width: w,
          height: h,
          outline: `${1.5 / zoom}px solid var(--primary)`,
        }}
      />
    );
  }
  if (!connecting) return null;
  const { from, to } = connecting;
  const line = { x: from.x, y: from.y, w: to.x - from.x, h: to.y - from.y, style: {} };
  const points = connectorPoints(line as Parameters<typeof connectorPoints>[0], source, target);
  return (
    <svg className="pointer-events-none absolute top-0 left-0 size-px overflow-visible">
      <polyline
        points={points.map((p) => `${p.x},${p.y}`).join(" ")}
        fill="none"
        stroke="var(--primary)"
        strokeWidth={2 / zoom}
        strokeDasharray={`${6 / zoom}`}
      />
      {target && (
        <rect
          x={target.x}
          y={target.y}
          width={target.w}
          height={target.h}
          rx={6}
          fill="none"
          stroke="var(--primary)"
          strokeWidth={3 / zoom}
        />
      )}
    </svg>
  );
}

function Marquee() {
  const marquee = useUi((s) => s.marquee);
  const camera = useUi((s) => s.camera);
  if (!marquee) return null;
  const { x, y } = toScreen(camera, marquee);
  return (
    <div
      className="pointer-events-none absolute border border-primary bg-primary/10"
      style={{ left: x, top: y, width: marquee.w * camera.zoom, height: marquee.h * camera.zoom }}
    />
  );
}

const HANDLES: { handle: Handle; className: string; cursor: string }[] = [
  { handle: "nw", className: "-top-1.5 -left-1.5", cursor: "nwse-resize" },
  { handle: "ne", className: "-top-1.5 -right-1.5", cursor: "nesw-resize" },
  { handle: "sw", className: "-bottom-1.5 -left-1.5", cursor: "nesw-resize" },
  { handle: "se", className: "-right-1.5 -bottom-1.5", cursor: "nwse-resize" },
];
const EDGES: { handle: Handle; className: string; cursor: string }[] = [
  { handle: "n", className: "-top-1 right-2 left-2 h-2", cursor: "ns-resize" },
  { handle: "s", className: "right-2 -bottom-1 left-2 h-2", cursor: "ns-resize" },
  { handle: "w", className: "top-2 bottom-2 -left-1 w-2", cursor: "ew-resize" },
  { handle: "e", className: "top-2 -right-1 bottom-2 w-2", cursor: "ew-resize" },
];

/** The outline and handles. Drawn in screen pixels, so they keep their size at any zoom. */
function Selection() {
  const canEdit = useCanEdit();
  const editing = useUi((s) => s.editing !== null);
  const camera = useUi((s) => s.camera);
  const selected = useSelected();
  const boxes = selected.filter((o) => o.type !== "connector");
  const bounds = boundsOf(boxes);
  if (!bounds) return null;
  const { x, y } = toScreen(camera, bounds);
  return (
    <>
      {boxes.length > 1 && boxes.map((o) => <Outline key={o.id} rect={o} />)}
      <div
        data-testid="selection"
        className="pointer-events-none absolute border-[1.5px] border-primary"
        style={{ left: x, top: y, width: bounds.w * camera.zoom, height: bounds.h * camera.zoom }}
      >
        {canEdit && !editing && (
          <>
            {EDGES.map((e) => (
              <div
                key={e.handle}
                data-handle={e.handle}
                className={cn("pointer-events-auto absolute", e.className)}
                style={{ cursor: e.cursor }}
              />
            ))}
            {HANDLES.map((h) => (
              <div
                key={h.handle}
                data-handle={h.handle}
                className={cn(
                  "pointer-events-auto absolute size-3 rounded-[3px] border-[1.5px] border-primary bg-white before:absolute before:-inset-2 pointer-fine:before:inset-0",
                  h.className,
                )}
                style={{ cursor: h.cursor }}
              />
            ))}
          </>
        )}
      </div>
    </>
  );
}

function useSelected() {
  const { store } = useBoard().connection;
  useObjects(); // renders again when anything on the board changes
  const selection = useUi((s) => s.selection);
  const dragged = useUi((s) => s.dragged);
  return selection
    .map((id) => {
      const object = store.get(id);
      return object && dragged[id] ? { ...object, ...dragged[id] } : object;
    })
    .filter((o) => o !== undefined);
}

function Outline({
  rect,
  color = "var(--primary)",
  children,
}: {
  rect: { x: number; y: number; w: number; h: number };
  color?: string;
  children?: ReactNode;
}) {
  const camera = useUi((s) => s.camera);
  const { x, y } = toScreen(camera, rect);
  return (
    <div
      className="pointer-events-none absolute"
      style={{
        left: x,
        top: y,
        width: rect.w * camera.zoom,
        height: rect.h * camera.zoom,
        outline: `1.5px solid ${color}`,
      }}
    >
      {children}
    </div>
  );
}

/** Other people's cursors and what they have selected. */
function People() {
  const participants = useParticipants();
  return participants.map((p) => {
    const color = colorOf(p.user.id);
    return (
      <div key={p.clientId}>
        {p.selection.slice(0, 20).map((id) => (
          <RemoteSelection key={id} id={id} color={color} name={p.user.name} />
        ))}
        {p.cursor && <Cursor at={p.cursor} color={color} name={p.user.name} />}
      </div>
    );
  });
}

function RemoteSelection({ id, color, name }: { id: string; color: string; name: string }) {
  const object = useObject(id);
  if (!object || object.type === "connector") return null;
  return (
    <Outline rect={object} color={color}>
      <span
        className="absolute -bottom-5 left-0 rounded-sm px-1 text-[10px] leading-4 whitespace-nowrap text-white"
        style={{ background: color }}
      >
        {name}
      </span>
    </Outline>
  );
}

function Cursor({
  at,
  color,
  name,
}: {
  at: { x: number; y: number };
  color: string;
  name: string;
}) {
  const camera = useUi((s) => s.camera);
  const { x, y } = toScreen(camera, at);
  return (
    <div
      data-testid="remote-cursor"
      className="pointer-events-none absolute top-0 left-0 z-10 transition-transform duration-75 ease-linear"
      style={{ transform: `translate(${x}px, ${y}px)` }}
    >
      <svg width="18" height="20" viewBox="0 0 18 20" aria-hidden="true">
        <path
          d="M1.5 1.5 6 17.5l3-6.4 6.8-1.9Z"
          fill={color}
          stroke="white"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
      <span
        className="absolute top-4 left-3.5 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-white"
        style={{ background: color }}
      >
        {name}
      </span>
    </div>
  );
}
