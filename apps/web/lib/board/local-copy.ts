import type { BoardView, UserView } from "@mirro/schemas";

/** What the page needs besides the document itself, kept so a board also opens offline. */
export interface BoardInfo {
  board: BoardView;
  user: UserView;
  realtimeUrl: string;
}

const key = (boardId: string) => `mirro:board:${boardId}`;

/**
 * The IndexedDB database of one person's copy of one board. The user is part of the name, so
 * on a shared computer nobody opens, or later uploads, somebody else's offline edits.
 */
export const databaseName = (boardId: string, userId: string) => `mirro:${boardId}:${userId}`;

export function saveInfo(info: BoardInfo) {
  try {
    localStorage.setItem(key(info.board.id), JSON.stringify(info));
  } catch {
    // Storage is full or blocked. Only opening this board offline is lost.
  }
}

export function loadInfo(boardId: string): BoardInfo | null {
  try {
    return JSON.parse(localStorage.getItem(key(boardId)) ?? "null") as BoardInfo | null;
  } catch {
    return null;
  }
}

/** Removes the copy of a board this person may no longer see. */
export function forgetBoard(boardId: string) {
  const info = loadInfo(boardId);
  if (!info) return;
  localStorage.removeItem(key(boardId));
  indexedDB.deleteDatabase(databaseName(boardId, info.user.id));
}

/** On sign-out: the next person at this computer must not find the boards. */
export function forgetEverything() {
  Object.keys(localStorage)
    .filter((k) => k.startsWith("mirro:board:"))
    .forEach((k) => forgetBoard(k.slice("mirro:board:".length)));
}
