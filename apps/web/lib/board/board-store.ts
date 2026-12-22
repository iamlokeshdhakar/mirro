import {
  byStackingOrder,
  commentsOf,
  getTitle,
  metaOf,
  objectsOf,
  readComments,
  readObject,
} from "@mirro/crdt";
import type { BoardComment, BoardObject } from "@mirro/schemas";
import * as Y from "yjs";

/**
 * A plain, read-only picture of the Yjs document for React.
 *
 * The document is the only source of truth. This class listens to it and keeps one plain
 * object per board object, replacing only those that changed. A component that shows one note
 * therefore renders again only when that note changes, no matter who changed it.
 */
export class BoardStore {
  readonly doc: Y.Doc;
  private objects = new Map<string, BoardObject>();
  private ordered: BoardObject[] = [];
  private comments: BoardComment[] = [];
  private listeners = new Set<() => void>();

  constructor(doc: Y.Doc) {
    this.doc = doc;
    objectsOf(doc).forEach((_, id) => this.read(id));
    this.reorder();
    this.comments = readComments(doc);
    objectsOf(doc).observeDeep(this.onObjects);
    metaOf(doc).observe(this.onMeta);
    commentsOf(doc).observe(this.onComments);
  }

  destroy() {
    objectsOf(this.doc).unobserveDeep(this.onObjects);
    metaOf(this.doc).unobserve(this.onMeta);
    commentsOf(this.doc).unobserve(this.onComments);
    this.listeners.clear();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  get = (id: string | null | undefined) => (id ? this.objects.get(id) : undefined);
  /** Bottom first. The array is replaced on every change, so it can be compared by identity. */
  getAll = () => this.ordered;
  getTitle = () => getTitle(this.doc);
  getComments = () => this.comments;

  private read(id: string) {
    const object = readObject(id, objectsOf(this.doc).get(id));
    if (object) this.objects.set(id, object);
    else this.objects.delete(id);
  }

  private reorder() {
    this.ordered = [...this.objects.values()].sort(byStackingOrder);
  }

  private notify() {
    this.listeners.forEach((listener) => listener());
  }

  private onObjects = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    const changed = new Set<string>();
    for (const event of events) {
      // The path leads from the objects map to what changed: its first step is the object's id.
      // An empty path means objects were added or removed.
      const id = event.path[0];
      if (typeof id === "string") changed.add(id);
      else event.changes.keys.forEach((_, key) => changed.add(key));
    }
    changed.forEach((id) => this.read(id));
    this.reorder();
    this.notify();
  };
  private onMeta = () => this.notify();
  private onComments = () => {
    this.comments = readComments(this.doc);
    this.notify();
  };
}
