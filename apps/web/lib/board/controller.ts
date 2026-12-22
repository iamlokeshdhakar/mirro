import {
  boundsOf,
  byStackingOrder,
  contains,
  createObject,
  deleteObjects,
  intersects,
  updateObject,
  withResolvedGeometry,
  type Rect,
} from "@mirro/crdt";
import {
  createObjectSchema,
  DEFAULT_SIZE,
  type Actor,
  type BoardObject,
  type CreateObjectInput,
  type ObjectStyle,
  type ObjectType,
} from "@mirro/schemas";
import { z } from "zod";
import type { BoardConnection } from "./connection";
import { useUi, type ConnectorEnd } from "./ui-store";
import { fit, resizeRect, scaleWithin, toWorld, zoomAt, type Handle } from "./view";

interface Point {
  x: number;
  y: number;
}
export interface PointerInput extends Point {
  id: number;
  button: number;
  shift: boolean;
  alt: boolean;
  touch: boolean;
  /** What is under the pointer. */
  objectId: string | null;
  handle: Handle | null;
}

type Gesture =
  | { kind: "pan"; from: Point; camera: Point }
  | { kind: "pinch"; distance: number; center: Point }
  | { kind: "marquee"; from: Point; keep: readonly string[] }
  | {
      kind: "move";
      from: Point;
      rects: Record<string, Rect>;
      moved: boolean;
      clicked: string;
      shift: boolean;
    }
  | { kind: "resize"; from: Point; handle: Handle; box: Rect; rects: Record<string, Rect> }
  | { kind: "draw"; type: ObjectType; from: Point }
  | { kind: "connect"; from: ConnectorEnd };

const COMMIT_INTERVAL_MS = 50;
const CURSOR_INTERVAL_MS = 50;
/** Pixels a pointer may tremble before a click becomes a drag. */
const DRAG_THRESHOLD = 4;
const clipboardSchema = z.object({
  mirro: z.literal(1),
  objects: z.array(createObjectSchema.and(z.object({ id: z.string() }))).max(2_000),
});

const rectOf = ({ x, y, w, h }: Rect): Rect => ({ x, y, w, h });
const spanOf = (a: Point, b: Point): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x),
  h: Math.abs(a.y - b.y),
});

/**
 * Turns pointer movements and commands into changes of the document.
 *
 * Kept out of the React components: they draw state and forward events, and everything that
 * edits the board can be read in this one place.
 */
export class CanvasController {
  private gesture: Gesture | null = null;
  private readonly pointers = new Map<number, Point>();
  private lastCommit = 0;
  private lastCursor = 0;
  private pasteCount = 0;
  private readonly connection: BoardConnection;
  private readonly me: Actor;

  constructor(connection: BoardConnection, me: Actor) {
    this.connection = connection;
    this.me = me;
  }

  get canEdit() {
    const { role, archived, closed } = this.connection.state.getState();
    return !archived && !closed && (role === "owner" || role === "editor");
  }
  private get doc() {
    return this.connection.doc;
  }
  private get store() {
    return this.connection.store;
  }

  // --- Pointer -----------------------------------------------------------------------

  pointerDown(input: PointerInput) {
    this.pointers.set(input.id, input);
    if (this.pointers.size === 2) return this.startPinch();
    if (this.pointers.size > 2) return;

    const { tool, camera, selection } = useUi.getState();
    const world = toWorld(camera, input);
    const onEmpty = !input.objectId && !input.handle;
    // A finger on empty space pans, since touch has no wheel or middle button.
    const pans =
      input.button === 1 || tool === "pan" || (tool === "select" && input.touch && onEmpty);
    if (pans) {
      if (onEmpty && input.button !== 1 && tool === "select") this.select([]);
      this.gesture = { kind: "pan", from: input, camera };
      return;
    }
    if (input.button !== 0) return;
    if (tool !== "select" && this.canEdit) {
      this.beginChange();
      if (tool === "connector") {
        const from = { id: this.connectable(input.objectId), ...world };
        this.gesture = { kind: "connect", from };
        useUi.setState({ connecting: { from, to: { id: null, ...world } } });
      } else {
        this.gesture = { kind: "draw", type: tool as ObjectType, from: world };
      }
      return;
    }
    if (input.handle && this.canEdit) {
      const rects = this.rectsOf(selection);
      const box = boundsOf(Object.values(rects));
      if (!box) return;
      this.beginChange();
      this.gesture = { kind: "resize", from: world, handle: input.handle, box, rects };
      return;
    }
    if (input.objectId) {
      const already = selection.includes(input.objectId);
      if (!already) this.select(input.shift ? [...selection, input.objectId] : [input.objectId]);
      const ids = this.withFrameContents(useUi.getState().selection);
      if (input.alt && this.canEdit) this.duplicate(0);
      this.gesture = {
        kind: "move",
        from: world,
        rects: this.canEdit ? this.rectsOf(input.alt ? useUi.getState().selection : ids) : {},
        moved: false,
        clicked: input.objectId,
        shift: input.shift && already,
      };
      return;
    }
    if (!input.shift) this.select([]);
    this.gesture = { kind: "marquee", from: world, keep: input.shift ? selection : [] };
  }

  pointerMove(input: PointerInput) {
    if (this.pointers.has(input.id)) this.pointers.set(input.id, input);
    const { camera } = useUi.getState();
    const world = toWorld(camera, input);
    this.shareCursor(world);
    const gesture = this.gesture;
    if (!gesture) return;

    switch (gesture.kind) {
      case "pan":
        useUi.setState({
          camera: {
            x: gesture.camera.x - (input.x - gesture.from.x) / camera.zoom,
            y: gesture.camera.y - (input.y - gesture.from.y) / camera.zoom,
            zoom: camera.zoom,
          },
        });
        return;
      case "pinch":
        return this.pinch(gesture);
      case "marquee": {
        const marquee = spanOf(gesture.from, world);
        const inside = this.objects()
          // A frame is large and lies behind everything, so it must be fully inside.
          .filter((o) => (o.type === "frame" ? contains(marquee, o) : intersects(marquee, o)))
          .map((o) => o.id);
        useUi.setState({ marquee });
        this.select([...new Set([...gesture.keep, ...inside])]);
        return;
      }
      case "move": {
        const dx = world.x - gesture.from.x;
        const dy = world.y - gesture.from.y;
        if (!gesture.moved) {
          if (Math.hypot(dx, dy) * camera.zoom < DRAG_THRESHOLD) return;
          gesture.moved = true;
          this.beginChange();
        }
        // Shift keeps the movement on one axis.
        const [mx, my] = input.shift ? (Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy]) : [dx, dy];
        this.drag(gesture.rects, (r) => ({ ...r, x: r.x + mx, y: r.y + my }));
        return;
      }
      case "resize": {
        const box = resizeRect(
          gesture.box,
          gesture.handle,
          world.x - gesture.from.x,
          world.y - gesture.from.y,
          input.shift,
        );
        this.drag(gesture.rects, (r) => scaleWithin(r, gesture.box, box));
        return;
      }
      case "draw":
        useUi.setState({ drawing: { type: gesture.type, rect: spanOf(gesture.from, world) } });
        return;
      case "connect":
        useUi.setState({
          connecting: {
            from: gesture.from,
            to: { id: this.connectable(input.objectId, gesture.from.id), ...world },
          },
        });
    }
  }

  pointerUp(input: PointerInput) {
    this.pointers.delete(input.id);
    const gesture = this.gesture;
    if (gesture?.kind === "pinch") {
      // Continue panning with the finger that is still down.
      const [rest] = this.pointers.values();
      this.gesture = rest ? { kind: "pan", from: rest, camera: useUi.getState().camera } : null;
      return;
    }
    this.gesture = null;
    if (!gesture) return;
    const { camera, dragged, drawing, connecting } = useUi.getState();
    const world = toWorld(camera, input);

    if (gesture.kind === "marquee") useUi.setState({ marquee: null });
    if (gesture.kind === "move" && !gesture.moved) {
      // A click: without shift it picks this one out of a group, with shift it removes it.
      const { selection } = useUi.getState();
      this.select(
        gesture.shift
          ? selection.filter((id) => id !== gesture.clicked)
          : input.shift
            ? selection
            : [gesture.clicked],
      );
    }
    if ((gesture.kind === "move" && gesture.moved) || gesture.kind === "resize") {
      this.commit(dragged);
      useUi.setState({ dragged: {} });
      this.endChange();
    }
    if (gesture.kind === "draw") {
      const big = drawing && Math.max(drawing.rect.w, drawing.rect.h) * camera.zoom > 12;
      this.createShape(gesture.type, big ? drawing.rect : gesture.from);
      useUi.setState({ drawing: null });
      this.endChange();
    }
    if (gesture.kind === "connect") {
      const to = connecting?.to ?? { id: null, ...world };
      const length = Math.hypot(to.x - gesture.from.x, to.y - gesture.from.y) * camera.zoom;
      if (length > 12) this.createConnector(gesture.from, to);
      useUi.setState({ connecting: null });
      this.endChange();
    }
  }

  /** The browser took the pointer away, for example for a system gesture. */
  pointerCancel(id: number) {
    this.pointers.delete(id);
    if (Object.keys(useUi.getState().dragged).length > 0) this.commit(useUi.getState().dragged);
    this.gesture = null;
    useUi.setState({ dragged: {}, marquee: null, drawing: null, connecting: null });
    this.endChange();
  }

  pointerLeave() {
    if (!this.gesture) this.connection.setPresence("cursor", null);
  }

  wheel(at: Point, dx: number, dy: number, zooms: boolean) {
    const { camera } = useUi.getState();
    useUi.setState({
      camera: zooms
        ? zoomAt(camera, at, camera.zoom * Math.exp(-dy * 0.01))
        : { ...camera, x: camera.x + dx / camera.zoom, y: camera.y + dy / camera.zoom },
    });
  }

  private startPinch() {
    if (Object.keys(useUi.getState().dragged).length > 0) this.commit(useUi.getState().dragged);
    useUi.setState({ dragged: {}, marquee: null, drawing: null, connecting: null });
    this.endChange();
    this.gesture = { kind: "pinch", ...this.pinchState() };
  }

  private pinchState() {
    const [a, b] = [...this.pointers.values()] as [Point, Point];
    return {
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  }

  private pinch(previous: Extract<Gesture, { kind: "pinch" }>) {
    const { camera } = useUi.getState();
    const now = this.pinchState();
    const moved = {
      ...camera,
      x: camera.x - (now.center.x - previous.center.x) / camera.zoom,
      y: camera.y - (now.center.y - previous.center.y) / camera.zoom,
    };
    const zoom = (camera.zoom * now.distance) / previous.distance;
    useUi.setState({ camera: zoomAt(moved, now.center, zoom) });
    this.gesture = { kind: "pinch", ...now };
  }

  private shareCursor(world: Point) {
    const now = Date.now();
    if (now - this.lastCursor < CURSOR_INTERVAL_MS) return;
    this.lastCursor = now;
    this.connection.setPresence("cursor", { x: Math.round(world.x), y: Math.round(world.y) });
  }

  // --- Changes -----------------------------------------------------------------------

  /** Everything until endChange() becomes one undo step, however long the drag takes. */
  private beginChange() {
    this.connection.undo.stopCapturing();
    this.connection.undo.captureTimeout = Number.MAX_SAFE_INTEGER;
  }
  private endChange() {
    this.connection.undo.captureTimeout = 500;
    this.connection.undo.stopCapturing();
  }
  private asOneStep<T>(change: () => T): T {
    this.beginChange();
    const result = this.doc.transact(change);
    this.endChange();
    return result;
  }

  private drag(rects: Record<string, Rect>, change: (r: Rect) => Rect) {
    const dragged = Object.fromEntries(Object.entries(rects).map(([id, r]) => [id, change(r)]));
    useUi.setState({ dragged });
    const now = Date.now();
    if (now - this.lastCommit >= COMMIT_INTERVAL_MS) this.commit(dragged);
  }

  private commit(rects: Readonly<Record<string, Rect>>) {
    this.lastCommit = Date.now();
    this.doc.transact(() => {
      for (const [id, rect] of Object.entries(rects)) {
        if (this.store.get(id)) updateObject(this.doc, id, roundRect(rect)); // else: deleted by someone else
      }
    });
  }

  private objects(): BoardObject[] {
    return this.store.getAll().map((o) => withResolvedGeometry(o, this.store.get));
  }

  /** Positions of what will move. An attached connector follows its objects by itself. */
  private rectsOf(ids: readonly string[]): Record<string, Rect> {
    const result: Record<string, Rect> = {};
    for (const id of ids) {
      const o = this.store.get(id);
      const attached = o?.type === "connector" && (o.metadata.sourceId || o.metadata.targetId);
      if (o && !attached) result[id] = rectOf(o);
    }
    return result;
  }

  /**
   * A frame takes along whatever lies inside it. What belongs to a frame follows from the
   * positions and isn't stored, so it can't disagree with what people see.
   */
  private withFrameContents(ids: readonly string[]): string[] {
    const result = new Set(ids);
    const all = this.store.getAll();
    for (const id of ids) {
      const frame = this.store.get(id);
      if (frame?.type !== "frame") continue;
      for (const o of all) if (o.id !== id && contains(frame, o)) result.add(o.id);
    }
    return [...result];
  }

  private connectable(id: string | null, except?: string | null): string | null {
    const type = this.store.get(id)?.type;
    return id && id !== except && type && type !== "connector" ? id : null;
  }

  select(ids: readonly string[]) {
    const { selection } = useUi.getState();
    if (ids.length === selection.length && ids.every((id, i) => id === selection[i])) return;
    useUi.setState({ selection: ids, editing: null });
    this.connection.setPresence("selection", ids.slice(0, 50));
  }

  selectedObjects(): BoardObject[] {
    return useUi
      .getState()
      .selection.map((id) => this.store.get(id))
      .filter((o) => o !== undefined);
  }

  edit(id: string) {
    if (!this.canEdit || !this.store.get(id)) return;
    this.select([id]);
    this.connection.undo.stopCapturing();
    useUi.setState({ editing: id });
  }

  /** `where` is a rectangle that was drawn, or a point that was clicked. */
  createShape(type: ObjectType, where: Rect | Point) {
    if (!this.canEdit) return;
    const size = DEFAULT_SIZE[type];
    const rect =
      "w" in where
        ? { ...where, w: Math.max(20, where.w), h: Math.max(20, where.h) }
        : type === "text"
          ? { ...where, ...size }
          : { x: where.x - size.w / 2, y: where.y - size.h / 2, ...size };
    const id = createObject(
      this.doc,
      {
        type,
        ...roundRect(rect),
        text: type === "frame" ? "Frame" : "",
        style: type === "sticky" ? { fill: useUi.getState().noteColor } : {},
      },
      this.me,
    );
    useUi.setState({ tool: "select" });
    if (type === "frame") this.select([id]);
    else this.edit(id);
  }

  private createConnector(from: ConnectorEnd, to: ConnectorEnd) {
    const id = createObject(
      this.doc,
      {
        type: "connector",
        x: Math.round(from.x),
        y: Math.round(from.y),
        w: Math.round(to.x - from.x),
        h: Math.round(to.y - from.y),
        metadata: { sourceId: from.id, targetId: to.id },
      },
      this.me,
    );
    useUi.setState({ tool: "select" });
    this.select([id]);
  }

  setText(id: string, text: string) {
    if (this.canEdit && this.store.get(id)) updateObject(this.doc, id, { text });
  }

  setSize(id: string, size: Partial<Rect>) {
    if (this.canEdit && this.store.get(id)) updateObject(this.doc, id, size);
  }

  setStyle(style: ObjectStyle) {
    if (!this.canEdit) return;
    this.asOneStep(() => {
      for (const o of this.selectedObjects()) updateObject(this.doc, o.id, { style });
    });
  }

  deleteSelection() {
    if (!this.canEdit) return;
    this.asOneStep(() => deleteObjects(this.doc, useUi.getState().selection));
    this.select([]);
  }

  nudge(dx: number, dy: number) {
    if (!this.canEdit) return;
    const rects = this.rectsOf(this.withFrameContents(useUi.getState().selection));
    this.commit(
      Object.fromEntries(
        Object.entries(rects).map(([id, r]) => [id, { ...r, x: r.x + dx, y: r.y + dy }]),
      ),
    );
  }

  restack(to: "front" | "back") {
    if (!this.canEdit) return;
    const all = this.store.getAll();
    const chosen = this.selectedObjects().sort(byStackingOrder);
    if (all.length === 0 || chosen.length === 0) return;
    const start = to === "front" ? all.at(-1)!.z + 1 : all[0]!.z - chosen.length;
    this.asOneStep(() => chosen.forEach((o, i) => updateObject(this.doc, o.id, { z: start + i })));
  }

  align(edge: "left" | "center" | "right" | "top" | "middle" | "bottom") {
    if (!this.canEdit) return;
    const rects = this.rectsOf(useUi.getState().selection);
    const box = boundsOf(Object.values(rects));
    if (!box) return;
    this.asOneStep(() => {
      for (const [id, r] of Object.entries(rects)) {
        const to = {
          left: { x: box.x },
          center: { x: box.x + (box.w - r.w) / 2 },
          right: { x: box.x + box.w - r.w },
          top: { y: box.y },
          middle: { y: box.y + (box.h - r.h) / 2 },
          bottom: { y: box.y + box.h - r.h },
        }[edge];
        updateObject(this.doc, id, to);
      }
    });
  }

  undo() {
    this.connection.undo.undo();
  }
  redo() {
    this.connection.undo.redo();
  }

  // --- Copy and paste ------------------------------------------------------------------

  /** The selection as text, for the clipboard. */
  copy(): string | null {
    const ids = this.withFrameContents(useUi.getState().selection);
    const objects = ids
      .map((id) => this.store.get(id))
      .filter((o) => o !== undefined)
      .sort(byStackingOrder)
      .map((o) => withResolvedGeometry(o, this.store.get))
      .map(({ id, type, x, y, w, h, text, style, metadata }) => ({
        ...{ id, type, x, y, w, h, text, style },
        metadata: { sourceId: metadata.sourceId ?? null, targetId: metadata.targetId ?? null },
      }));
    if (objects.length === 0) return null;
    this.pasteCount = 0;
    return JSON.stringify({ mirro: 1, objects });
  }

  /** Returns false when the text isn't a copied selection. */
  paste(text: string): boolean {
    if (!this.canEdit) return false;
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return false;
    }
    // The clipboard can hold anything, so it is checked like a request to the API.
    const parsed = clipboardSchema.safeParse(data);
    if (!parsed.success) return false;
    this.insertCopies(parsed.data.objects, 24 * ++this.pasteCount);
    return true;
  }

  pasteAsNote(text: string) {
    if (!this.canEdit || !text.trim()) return;
    const { camera, size, noteColor } = useUi.getState();
    const middle = toWorld(camera, { x: size.width / 2, y: size.height / 2 });
    const { w, h } = DEFAULT_SIZE.sticky;
    const id = this.asOneStep(() =>
      createObject(
        this.doc,
        {
          type: "sticky",
          ...roundRect({ x: middle.x - w / 2, y: middle.y - h / 2, w, h }),
          text: text.trim().slice(0, 2_000),
          style: { fill: noteColor },
        },
        this.me,
      ),
    );
    this.select([id]);
  }

  duplicate(offset = 24) {
    const copied = this.canEdit ? this.copy() : null;
    if (copied) this.insertCopies(clipboardSchema.parse(JSON.parse(copied)).objects, offset);
  }

  private insertCopies(objects: (CreateObjectInput & { id: string })[], offset: number) {
    // Connectors must point at the copies. An end whose object wasn't copied becomes free.
    const newIds = new Map(objects.map((o) => [o.id, crypto.randomUUID() as string]));
    this.asOneStep(() => {
      for (const { id, metadata, ...input } of objects) {
        createObject(
          this.doc,
          {
            ...input,
            x: input.x + offset,
            y: input.y + offset,
            metadata: {
              sourceId: newIds.get(metadata?.sourceId ?? "") ?? null,
              targetId: newIds.get(metadata?.targetId ?? "") ?? null,
            },
          },
          this.me,
          newIds.get(id),
        );
      }
    });
    this.select([...newIds.values()]);
  }

  /** Inserts prepared objects as one undo step and shows them. Used by the AI panel. */
  insert(inputs: { id: string; input: CreateObjectInput }[]) {
    if (!this.canEdit) return;
    this.asOneStep(() =>
      inputs.forEach(({ id, input }) => createObject(this.doc, input, this.me, id)),
    );
    this.select(inputs.filter(({ input }) => input.type !== "connector").map(({ id }) => id));
  }

  /** Changes several objects as one undo step. */
  updateMany(
    patches: { id: string; patch: Parameters<typeof updateObject>[2] }[],
    frames: CreateObjectInput[] = [],
  ) {
    if (!this.canEdit) return;
    this.asOneStep(() => {
      frames.forEach((input) => createObject(this.doc, input, this.me));
      for (const { id, patch } of patches)
        if (this.store.get(id)) updateObject(this.doc, id, patch);
    });
  }

  // --- View --------------------------------------------------------------------------

  zoomBy(factor: number) {
    const { camera, size } = useUi.getState();
    const middle = { x: size.width / 2, y: size.height / 2 };
    useUi.setState({ camera: zoomAt(camera, middle, camera.zoom * factor) });
  }
  resetZoom() {
    const { camera } = useUi.getState();
    this.zoomBy(1 / camera.zoom);
  }
  fit(ids?: readonly string[]) {
    const objects = this.objects().filter((o) => !ids || ids.includes(o.id));
    const bounds = boundsOf(objects);
    const { size } = useUi.getState();
    useUi.setState({
      camera: bounds
        ? fit(bounds, size, Math.min(80, size.width * 0.08))
        : { x: -size.width / 2, y: -size.height / 2, zoom: 1 },
    });
  }
  /** Moves the view so that a world point is in the middle. */
  centerOn(point: Point) {
    const { camera, size } = useUi.getState();
    useUi.setState({
      camera: {
        ...camera,
        x: point.x - size.width / 2 / camera.zoom,
        y: point.y - size.height / 2 / camera.zoom,
      },
    });
  }
}

const roundRect = (r: Rect): Rect => ({
  x: Math.round(r.x),
  y: Math.round(r.y),
  w: Math.round(r.w),
  h: Math.round(r.h),
});
