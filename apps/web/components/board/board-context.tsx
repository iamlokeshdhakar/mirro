"use client";

import type { Rect } from "@mirro/crdt";
import type { BoardObject, UserView } from "@mirro/schemas";
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { BoardConnection, ConnectionState, Participant } from "@/lib/board/connection";
import type { CanvasController } from "@/lib/board/controller";
import type { BoardInfo } from "@/lib/board/local-copy";
import { useUi } from "@/lib/board/ui-store";

export interface OpenBoard {
  info: BoardInfo;
  me: UserView;
  connection: BoardConnection;
  controller: CanvasController;
}

export const BoardContext = createContext<OpenBoard | null>(null);

export function useBoard(): OpenBoard {
  const board = useContext(BoardContext);
  if (!board) throw new Error("useBoard needs a BoardContext around it");
  return board;
}

export function useConnection<T>(pick: (state: ConnectionState) => T): T {
  return useBoard().connection.state(pick);
}

export function useCanEdit(): boolean {
  return useConnection(
    (s) => !s.archived && !s.closed && (s.role === "owner" || s.role === "editor"),
  );
}

/** One object, at the position it is being dragged to if it is being dragged. */
export function useObject(id: string | null | undefined): BoardObject | undefined {
  const { store } = useBoard().connection;
  const get = () => store.get(id);
  const object = useSyncExternalStore(store.subscribe, get, get);
  const dragged: Rect | undefined = useUi((s) => (id ? s.dragged[id] : undefined));
  return object && dragged ? { ...object, ...dragged } : object;
}

export function useObjects(): BoardObject[] {
  const { store } = useBoard().connection;
  return useSyncExternalStore(store.subscribe, store.getAll, store.getAll);
}

export function useComments() {
  const { store } = useBoard().connection;
  return useSyncExternalStore(store.subscribe, store.getComments, store.getComments);
}

export function useTitle(): string {
  const { connection, info } = useBoard();
  const get = connection.store.getTitle;
  return useSyncExternalStore(connection.store.subscribe, get, get) ?? info.board.title;
}

/** Everybody on the board, this browser tab excluded. */
export function useParticipants(): Participant[] {
  const { awareness } = useBoard().connection;
  const [participants, setParticipants] = useState<Participant[]>([]);
  useEffect(() => {
    const update = () => {
      const others: Participant[] = [];
      awareness.getStates().forEach((state, clientId) => {
        const user = state["user"] as Participant["user"] | undefined;
        if (clientId === awareness.clientID || !user?.id) return;
        others.push({
          clientId,
          user,
          cursor: (state["cursor"] as Participant["cursor"]) ?? null,
          selection: Array.isArray(state["selection"]) ? (state["selection"] as string[]) : [],
        });
      });
      setParticipants(others);
    };
    update();
    awareness.on("change", update);
    return () => awareness.off("change", update);
  }, [awareness]);
  return participants;
}
