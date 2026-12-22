import type { Rect } from "@mirro/crdt";
import type { ObjectType } from "@mirro/schemas";
import { create } from "zustand";
import type { Camera, Size } from "./view";

export type Tool = "select" | "pan" | ObjectType;
export type Panel = "ai" | "comments" | null;

/** An end of a connector being drawn: an object, or a free point. */
export interface ConnectorEnd {
  id: string | null;
  x: number;
  y: number;
}

interface UiState {
  tool: Tool;
  noteColor: string;
  camera: Camera;
  size: Size;
  selection: readonly string[];
  /** The object whose text is being typed. */
  editing: string | null;
  /**
   * Positions of objects that are being dragged right now. They are drawn from here on every
   * frame, while the document only gets a new position every 50 ms.
   */
  dragged: Readonly<Record<string, Rect>>;
  marquee: Rect | null;
  /** The outline of a shape that is being drawn. */
  drawing: { type: ObjectType; rect: Rect } | null;
  connecting: { from: ConnectorEnd; to: ConnectorEnd } | null;
  panel: Panel;
}

const initial: UiState = {
  tool: "select",
  noteColor: "#FDE68A",
  camera: { x: 0, y: 0, zoom: 1 },
  size: { width: 0, height: 0 },
  selection: [],
  editing: null,
  dragged: {},
  marquee: null,
  drawing: null,
  connecting: null,
  panel: null,
};

/** This person's own view of the board. None of it is shared or saved. */
export const useUi = create<UiState>(() => initial);
export const resetUi = () => useUi.setState({ ...initial, size: useUi.getState().size });
