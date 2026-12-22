import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import type { Role } from "@mirro/schemas";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { api, ApiError } from "../api";
import { BoardStore } from "./board-store";
import { databaseName, type BoardInfo } from "./local-copy";

export interface ConnectionState {
  /** The copy in IndexedDB has been read, so there is something to show. */
  loaded: boolean;
  network: "connecting" | "online" | "reconnecting" | "offline";
  /** Everything typed here has reached the server. */
  synced: boolean;
  /** The first sync with the server is done, so an empty board really is empty. */
  everSynced: boolean;
  role: Role;
  archived: boolean;
  /** Set when this person can't open the board any more. */
  closed: "forbidden" | "not-found" | "unauthenticated" | null;
}

export interface Participant {
  clientId: number;
  user: { id: string; name: string; role: Role };
  cursor: { x: number; y: number } | null;
  selection: string[];
}

const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;

/**
 * One open board: its Yjs document, the copy in IndexedDB, and the live connection.
 *
 * Edits go into the document first, and from there to IndexedDB and to the server
 * independently. Offline is therefore not a special mode: the server part is simply behind,
 * and on reconnect Yjs exchanges what each side is missing.
 */
export class BoardConnection {
  readonly doc = new Y.Doc();
  readonly store: BoardStore;
  readonly undo: Y.UndoManager;
  readonly state: UseBoundStore<StoreApi<ConnectionState>>;
  private readonly boardId: string;
  private readonly disk: IndexeddbPersistence;
  private readonly socket: HocuspocusProviderWebsocket;
  private readonly provider: HocuspocusProvider;
  private readonly aiListeners = new Set<(jobId: string) => void>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retries = 0;

  constructor(info: BoardInfo) {
    this.boardId = info.board.id;
    this.state = create<ConnectionState>(() => ({
      loaded: false,
      network: navigator.onLine ? "connecting" : "offline",
      synced: false,
      everSynced: false,
      role: info.board.role,
      archived: info.board.archivedAt !== null,
      closed: null,
    }));
    this.store = new BoardStore(this.doc);
    // By default this follows changes without an origin, which are the ones made here. Changes
    // from the server and from IndexedDB carry an origin, so undo never touches other people's.
    this.undo = new Y.UndoManager([this.doc.getMap("objects"), this.doc.getMap("meta")]);

    this.disk = new IndexeddbPersistence(databaseName(this.boardId, info.user.id), this.doc);
    this.disk.whenSynced.then(
      () => this.state.setState({ loaded: true }),
      () => this.state.setState({ loaded: true }), // no IndexedDB, as in some private windows
    );

    this.socket = new HocuspocusProviderWebsocket({
      url: info.realtimeUrl,
      // Waits 0.5, 1, 2 ... up to 15 seconds between attempts. The random part keeps everyone
      // from returning in the same instant after a restart.
      delay: 500,
      minDelay: 250,
      factor: 2,
      maxDelay: 15_000,
      jitter: true,
    });
    this.provider = new HocuspocusProvider({
      websocketProvider: this.socket,
      name: this.boardId,
      document: this.doc,
      // Asked for on every connect. It travels in the first message, never in the URL.
      token: async () =>
        (await api<{ token: string }>("POST", `/api/boards/${this.boardId}/realtime-token`)).token,
      onStatus: ({ status }) => {
        if (status !== "connected") this.onNetworkLost();
      },
      onAuthenticated: () => {
        this.retries = 0;
        this.state.setState({ network: "online" });
      },
      onAuthenticationFailed: ({ reason }) => void this.onRefused(reason),
      onSynced: () => this.state.setState({ everSynced: true }),
      onUnsyncedChanges: ({ number }) =>
        this.state.setState({ synced: number === 0 && this.provider?.isSynced !== false }),
      onStateless: ({ payload }) => this.onNotice(payload),
    });
    // The server fills in name and role from the token, whatever is sent here.
    this.provider.setAwarenessField("user", { id: info.user.id, name: info.user.name });
    this.provider.attach();
    window.addEventListener("online", this.onOnline);
    window.addEventListener("offline", this.onOffline);
  }

  destroy() {
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("offline", this.onOffline);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.provider.destroy();
    this.socket.destroy();
    this.undo.destroy();
    this.store.destroy();
    void this.disk.destroy();
    this.doc.destroy();
  }

  get awareness() {
    return this.provider.awareness!;
  }

  setPresence(field: "cursor" | "selection", value: unknown) {
    this.provider.setAwarenessField(field, value);
  }

  onAiJob(listener: (jobId: string) => void) {
    this.aiListeners.add(listener);
    return () => void this.aiListeners.delete(listener);
  }

  /** Deletes the copy on this device, unsaved edits included. */
  async discardLocalCopy() {
    await this.disk.clearData();
  }

  private onNetworkLost() {
    const { network } = this.state.getState();
    this.state.setState({
      synced: false,
      network: !navigator.onLine ? "offline" : network === "connecting" ? network : "reconnecting",
    });
  }

  private onOffline = () => {
    this.state.setState({ network: "offline", synced: false });
    // A dead socket can look open for a minute, so close it now.
    this.socket.disconnect();
  };

  private onOnline = () => {
    this.state.setState({ network: "reconnecting" });
    void this.socket.connect();
  };

  private async onRefused(reason: string) {
    if (reason === "forbidden" || reason === "not-found") {
      this.close(reason);
      return;
    }
    // Anything else can pass: a token that has just expired, a database that is restarting, or
    // an API that doesn't answer. Ask the API why, and otherwise try again.
    try {
      await api("GET", `/api/boards/${this.boardId}`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return this.close("unauthenticated");
      if (error instanceof ApiError && error.status === 403) return this.close("forbidden");
      if (error instanceof ApiError && error.status === 404) return this.close("not-found");
    }
    this.onNetworkLost();
    const delay = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** this.retries++);
    this.retryTimer = setTimeout(() => void this.provider.authenticate(), delay);
  }

  private close(closed: NonNullable<ConnectionState["closed"]>) {
    this.state.setState({ closed, synced: false });
    this.socket.disconnect();
  }

  private onNotice(payload: string) {
    const notice = JSON.parse(payload) as
      | { type: "access-changed"; role: Role; archived: boolean }
      | { type: "access-revoked" }
      | { type: "ai-job"; jobId: string };
    if (notice.type === "access-changed") {
      this.state.setState({ role: notice.role, archived: notice.archived });
    } else if (notice.type === "access-revoked") {
      this.close("forbidden");
    } else if (notice.type === "ai-job") {
      this.aiListeners.forEach((listener) => listener(notice.jobId));
    }
  }
}
