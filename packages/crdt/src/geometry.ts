import type { BoardObject } from "@mirro/schemas";

export interface Point {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const center = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Where a line from the middle of `rect` towards `to` crosses its edge. */
function edgePoint(rect: Rect, to: Point, isEllipse: boolean): Point {
  const c = center(rect);
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if ((dx === 0 && dy === 0) || rect.w === 0 || rect.h === 0) return c;
  const nx = dx / (rect.w / 2);
  const ny = dy / (rect.h / 2);
  const scale = isEllipse ? 1 / Math.hypot(nx, ny) : 1 / Math.max(Math.abs(nx), Math.abs(ny));
  return { x: c.x + dx * scale, y: c.y + dy * scale };
}

type Side = "left" | "right" | "top" | "bottom";

function sideFacing(rect: Rect, to: Point): Side {
  const c = center(rect);
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  // Compare against the shape's proportions, so a wide box still exits top or bottom.
  if (Math.abs(dx) * rect.h > Math.abs(dy) * rect.w) return dx > 0 ? "right" : "left";
  return dy > 0 ? "bottom" : "top";
}

/** Between boxes, an elbow needs this much room to bend. */
const ROOM_FOR_ELBOW = 40;
const MAX_BEFORE_TURN = 100;

/**
 * Boxes side by side are joined through the gap between them, also when one stands much lower.
 * Leaving through the bottom instead would lead the line across the boxes in that column.
 */
function sidesAcrossGap(from: Rect, to: Rect): [Side, Side] | null {
  if (to.x - (from.x + from.w) >= ROOM_FOR_ELBOW) return ["right", "left"];
  if (from.x - (to.x + to.w) >= ROOM_FOR_ELBOW) return ["left", "right"];
  return null;
}

function sideMiddle(rect: Rect, side: Side): Point {
  const c = center(rect);
  if (side === "left") return { x: rect.x, y: c.y };
  if (side === "right") return { x: rect.x + rect.w, y: c.y };
  if (side === "top") return { x: c.x, y: rect.y };
  return { x: c.x, y: rect.y + rect.h };
}

/**
 * The points a connector passes through.
 *
 * Attached ends are worked out from the objects' current position every time, and are
 * never stored. That is why a connector stays attached when somebody else moves the
 * object it points at: there is no second copy of the position to update. An end whose
 * object is missing (deleted by someone else at the same moment) falls back to the
 * connector's own x, y, w, h.
 */
export function connectorPoints(
  connector: BoardObject,
  source: BoardObject | undefined,
  target: BoardObject | undefined,
): Point[] {
  const freeStart = { x: connector.x, y: connector.y };
  const freeEnd = { x: connector.x + connector.w, y: connector.y + connector.h };
  const towardsStart = source ? center(source) : freeStart;
  const towardsEnd = target ? center(target) : freeEnd;

  if (connector.style.route !== "elbow") {
    return [
      source ? edgePoint(source, towardsEnd, source.type === "ellipse") : freeStart,
      target ? edgePoint(target, towardsStart, target.type === "ellipse") : freeEnd,
    ];
  }

  const sides = source && target ? sidesAcrossGap(source, target) : null;
  const startSide = sides?.[0] ?? (source ? sideFacing(source, towardsEnd) : null);
  const start = source && startSide ? sideMiddle(source, startSide) : freeStart;
  const endSide = sides?.[1] ?? (target ? sideFacing(target, towardsStart) : null);
  const end = target && endSide ? sideMiddle(target, endSide) : freeEnd;

  const isHorizontal = (side: Side | null) =>
    side === null
      ? Math.abs(end.x - start.x) >= Math.abs(end.y - start.y)
      : side === "left" || side === "right";
  const leavesSideways = isHorizontal(startSide);
  const arrivesSideways = isHorizontal(endSide);

  if (leavesSideways && arrivesSideways) {
    // Turns early on a long way, before the boxes that may stand in between.
    const half = (end.x - start.x) / 2;
    const mid = start.x + Math.sign(half) * Math.min(Math.abs(half), MAX_BEFORE_TURN);
    return [start, { x: mid, y: start.y }, { x: mid, y: end.y }, end];
  }
  if (!leavesSideways && !arrivesSideways) {
    const mid = (start.y + end.y) / 2;
    return [start, { x: start.x, y: mid }, { x: end.x, y: mid }, end];
  }
  return [start, leavesSideways ? { x: end.x, y: start.y } : { x: start.x, y: end.y }, end];
}

/** A connector's box runs from its first point to its last, so w and h can be negative. */
export function withResolvedGeometry(
  object: BoardObject,
  lookup: (id: string) => BoardObject | undefined,
): BoardObject {
  if (object.type !== "connector") return object;
  const { sourceId, targetId } = object.metadata;
  if (!sourceId && !targetId) return object;
  const points = connectorPoints(
    object,
    sourceId ? lookup(sourceId) : undefined,
    targetId ? lookup(targetId) : undefined,
  );
  const start = points[0]!;
  const end = points[points.length - 1]!;
  return { ...object, x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y };
}

export function boundsOf(objects: Iterable<Rect>): Rect | null {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const r of objects) {
    x1 = Math.min(x1, r.x, r.x + r.w);
    y1 = Math.min(y1, r.y, r.y + r.h);
    x2 = Math.max(x2, r.x, r.x + r.w);
    y2 = Math.max(y2, r.y, r.y + r.h);
  }
  return x1 === Infinity ? null : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function intersects(a: Rect, b: Rect): boolean {
  const ax = Math.min(a.x, a.x + a.w);
  const ay = Math.min(a.y, a.y + a.h);
  const bx = Math.min(b.x, b.x + b.w);
  const by = Math.min(b.y, b.y + b.h);
  return (
    ax <= bx + Math.abs(b.w) &&
    bx <= ax + Math.abs(a.w) &&
    ay <= by + Math.abs(b.h) &&
    by <= ay + Math.abs(a.h)
  );
}

export function contains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}
