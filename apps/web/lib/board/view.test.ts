import { describe, expect, it } from "vitest";
import {
  fit,
  renderedArea,
  resizeRect,
  scaleWithin,
  shiftCaret,
  toScreen,
  toWorld,
  zoomAt,
} from "./view";

const camera = { x: 100, y: -50, zoom: 0.5 };
const size = { width: 1000, height: 800 };

describe("camera", () => {
  it("converts to world and back", () => {
    expect(toScreen(camera, toWorld(camera, { x: 33, y: 77 }))).toEqual({ x: 33, y: 77 });
  });
  it("keeps the point under the pointer in place while zooming", () => {
    const at = { x: 400, y: 300 };
    const zoomed = zoomAt(camera, at, 2);
    expect(toWorld(zoomed, at)).toEqual(toWorld(camera, at));
    expect(zoomAt(camera, at, 999).zoom).toBe(4);
  });
  it("fits bounds into the middle of the screen", () => {
    const view = fit({ x: 0, y: 0, w: 4000, h: 1000 }, size);
    expect(toScreen(view, { x: 2000, y: 500 }).x).toBeCloseTo(500);
    expect(toScreen(view, { x: 2000, y: 500 }).y).toBeCloseTo(400);
    expect(toScreen(view, { x: 0, y: 0 }).x).toBeCloseTo(80);
  });
  it("renders more than what is visible, and the same area after a small movement", () => {
    const area = renderedArea(camera, size);
    expect(area.x).toBeLessThan(camera.x);
    expect(area.x + area.w).toBeGreaterThan(camera.x + size.width / camera.zoom);
    expect(renderedArea({ ...camera, x: camera.x + 5 }, size)).toEqual(area);
  });
});

describe("resizing", () => {
  const box = { x: 10, y: 10, w: 100, h: 50 };
  it("keeps the opposite side in place", () => {
    expect(resizeRect(box, "nw", -10, -5, false)).toEqual({ x: 0, y: 5, w: 110, h: 55 });
    expect(resizeRect(box, "e", 40, 999, false)).toEqual({ x: 10, y: 10, w: 140, h: 50 });
  });
  it("never flips or disappears", () => {
    expect(resizeRect(box, "w", 500, 0, false)).toEqual({ x: 90, y: 10, w: 20, h: 50 });
  });
  it("can keep the ratio", () => {
    expect(resizeRect(box, "se", 100, 0, true)).toEqual({ x: 10, y: 10, w: 200, h: 100 });
  });
  it("scales the members of a group", () => {
    const to = { x: 0, y: 0, w: 200, h: 100 };
    expect(scaleWithin({ x: 60, y: 10, w: 50, h: 50 }, box, to)).toEqual({
      x: 100,
      y: 0,
      w: 100,
      h: 100,
    });
  });
});

describe("shiftCaret", () => {
  it.each([
    ["hello", "hello!", 2, 2],
    ["hello", "oh hello", 5, 8],
    ["hello world", "hello", 11, 5],
    ["abcdef", "abXXef", 4, 4],
    ["abcdef", "abef", 3, 2],
  ])("%j to %j moves %i to %i", (before, after, caret, expected) => {
    expect(shiftCaret(before, after, caret)).toBe(expected);
  });
});
