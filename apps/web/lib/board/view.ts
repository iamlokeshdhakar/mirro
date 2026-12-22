import type { Rect } from "@mirro/crdt";

/**
 * World coordinates are what objects are stored in. Screen coordinates are pixels inside the
 * canvas element. The camera says which world point is at the top left, and how large a world
 * unit is drawn.
 */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}
export interface Size {
  width: number;
  height: number;
}
interface Point {
  x: number;
  y: number;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;
export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

export const toWorld = (camera: Camera, p: Point): Point => ({
  x: camera.x + p.x / camera.zoom,
  y: camera.y + p.y / camera.zoom,
});
export const toScreen = (camera: Camera, p: Point): Point => ({
  x: (p.x - camera.x) * camera.zoom,
  y: (p.y - camera.y) * camera.zoom,
});

/** Zooms so that whatever is under `at` (screen) stays under it. */
export function zoomAt(camera: Camera, at: Point, zoom: number): Camera {
  const next = clampZoom(zoom);
  const fixed = toWorld(camera, at);
  return { x: fixed.x - at.x / next, y: fixed.y - at.y / next, zoom: next };
}

export function fit(bounds: Rect, size: Size, padding = 80, maxZoom = 1): Camera {
  const zoom = clampZoom(
    Math.min(
      maxZoom,
      Math.max(1, size.width - padding * 2) / Math.max(1, bounds.w),
      Math.max(1, size.height - padding * 2) / Math.max(1, bounds.h),
    ),
  );
  return {
    x: bounds.x + bounds.w / 2 - size.width / 2 / zoom,
    y: bounds.y + bounds.h / 2 - size.height / 2 / zoom,
    zoom,
  };
}

/**
 * The world area whose objects are rendered: the visible part plus half a screen on each side,
 * snapped to a coarse grid. Because of the grid, most camera movements give the same area, and
 * React has nothing to do while panning.
 */
export function renderedArea(camera: Camera, size: Size): Rect {
  // Powers of two, so that the grid also stays the same during small zoom changes.
  const step = 2 ** Math.ceil(Math.log2(Math.max(size.width, size.height, 1) / 2 / camera.zoom));
  const x1 = Math.floor(camera.x / step - 1) * step;
  const y1 = Math.floor(camera.y / step - 1) * step;
  const x2 = Math.ceil((camera.x + size.width / camera.zoom) / step + 1) * step;
  const y2 = Math.ceil((camera.y + size.height / camera.zoom) / step + 1) * step;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const MIN_SIZE = 20;

/** The new outline when a handle is dragged by (dx, dy). The opposite side stays in place. */
export function resizeRect(
  box: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  keepRatio: boolean,
): Rect {
  const west = handle.includes("w");
  const north = handle.includes("n");
  let w = handle.includes("e") ? box.w + dx : west ? box.w - dx : box.w;
  let h = handle.includes("s") ? box.h + dy : north ? box.h - dy : box.h;
  if (keepRatio && box.w > 0 && box.h > 0) {
    const scale =
      handle === "n" || handle === "s"
        ? h / box.h
        : handle === "e" || handle === "w"
          ? w / box.w
          : Math.max(w / box.w, h / box.h);
    const safe = Math.max(scale, MIN_SIZE / Math.min(box.w, box.h));
    w = box.w * safe;
    h = box.h * safe;
  }
  w = Math.max(MIN_SIZE, w);
  h = Math.max(MIN_SIZE, h);
  return { x: west ? box.x + box.w - w : box.x, y: north ? box.y + box.h - h : box.y, w, h };
}

/** Moves `rect` along when the box around it changes from `from` to `to`. */
export function scaleWithin(rect: Rect, from: Rect, to: Rect): Rect {
  const sx = from.w === 0 ? 1 : to.w / from.w;
  const sy = from.h === 0 ? 1 : to.h / from.h;
  return {
    x: to.x + (rect.x - from.x) * sx,
    y: to.y + (rect.y - from.y) * sy,
    w: rect.w * sx,
    h: rect.h * sy,
  };
}

/** Where the text cursor belongs after somebody else changed the text around it. */
export function shiftCaret(before: string, after: string, caret: number): number {
  let start = 0;
  const shortest = Math.min(before.length, after.length);
  while (start < shortest && before[start] === after[start]) start++;
  if (caret <= start) return caret;
  let end = 0;
  while (end < shortest - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  const oldEnd = before.length - end;
  // Behind the change the cursor moves with the text. Inside it, it goes to the change's end.
  return caret >= oldEnd ? caret + after.length - before.length : after.length - end;
}
