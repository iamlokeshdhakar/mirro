import {
  DEFAULT_SIZE,
  invalidSizeKey,
  type Actor,
  type BoardComment,
  type BoardObject,
  type CreateCommentInput,
  type CreateObjectInput,
  type ObjectType,
  type PatchObjectInput,
} from "@mirro/schemas";
import { OBJECT_TYPES } from "@mirro/schemas";
import * as Y from "yjs";
import { withResolvedGeometry } from "./geometry.ts";

/**
 * The shared document of one board, and every way to change it.
 *
 *   meta      Y.Map   { title }
 *   objects   Y.Map   id -> Y.Map { type, x, y, w, h, z, text: Y.Text, style: Y.Map, ... }
 *   comments  Y.Map   id -> plain comment
 *
 * The browser and the realtime service both call the functions below. The only difference
 * is which copy of the document they pass in, and Yjs merges the copies.
 *
 * Each object is a Y.Map, not a JSON value, so that two people changing different
 * properties of the same object both keep their change. Its text is a Y.Text, so two
 * people typing in the same note are merged letter by letter.
 */
export type ObjectMap = Y.Map<unknown>;

export const objectsOf = (doc: Y.Doc) => doc.getMap<ObjectMap>("objects");
export const metaOf = (doc: Y.Doc) => doc.getMap<unknown>("meta");
export const commentsOf = (doc: Y.Doc) => doc.getMap<BoardComment>("comments");

export class ObjectNotFoundError extends Error {
  constructor(id: string) {
    super(`Object ${id} does not exist on this board`);
  }
}
export class InvalidObjectError extends Error {}

const num = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;
const str = (value: unknown) => (typeof value === "string" ? value : "");
const plain = (value: unknown) => (value instanceof Y.Map ? value.toJSON() : {});

/**
 * Turns a stored object into a plain one, or null if it isn't usable.
 *
 * Browsers write to the document directly, so a broken or hostile client can store
 * anything. Reading defensively means one bad entry can't take the board down.
 */
export function readObject(id: string, map: unknown): BoardObject | null {
  if (!(map instanceof Y.Map)) return null;
  const type = map.get("type") as ObjectType;
  if (!OBJECT_TYPES.includes(type)) return null;
  const text = map.get("text");
  return {
    id,
    type,
    x: num(map.get("x"), 0),
    y: num(map.get("y"), 0),
    w: num(map.get("w"), DEFAULT_SIZE[type].w),
    h: num(map.get("h"), DEFAULT_SIZE[type].h),
    z: num(map.get("z"), 0),
    text: text instanceof Y.Text ? text.toString() : str(text),
    style: plain(map.get("style")),
    metadata: plain(map.get("metadata")),
    createdAt: str(map.get("createdAt")),
    updatedAt: str(map.get("updatedAt")),
    createdBy: str(map.get("createdBy")),
  };
}

export const byStackingOrder = (a: BoardObject, b: BoardObject) =>
  a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** All objects, bottom first, with the real position of attached connectors. */
export function readObjects(doc: Y.Doc): BoardObject[] {
  const byId = new Map<string, BoardObject>();
  objectsOf(doc).forEach((map, id) => {
    const object = readObject(id, map);
    if (object) byId.set(id, object);
  });
  return [...byId.values()]
    .map((object) => withResolvedGeometry(object, (id) => byId.get(id)))
    .sort(byStackingOrder);
}

function getObjectMap(doc: Y.Doc, id: string): ObjectMap {
  const map = objectsOf(doc).get(id);
  if (!(map instanceof Y.Map)) throw new ObjectNotFoundError(id);
  return map;
}

function topZ(doc: Y.Doc): number {
  let max = 0;
  objectsOf(doc).forEach((map) => (max = Math.max(max, num(map.get("z"), 0))));
  return max;
}

/** Writes only what differs, so an unchanged value never overrides somebody else's edit. */
function mergeInto(map: Y.Map<unknown>, values: Record<string, unknown>) {
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && map.get(key) !== value) map.set(key, value);
  }
}

function childMap(parent: ObjectMap, key: string): Y.Map<unknown> {
  const existing = parent.get(key);
  if (existing instanceof Y.Map) return existing;
  const created = new Y.Map<unknown>();
  parent.set(key, created);
  return created;
}

/** A new document with some content, in the form that the update log stores. */
export function newDocumentWith(fill: (doc: Y.Doc) => void) {
  const doc = new Y.Doc();
  fill(doc);
  const update = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}

/**
 * Creating an id that already exists changes nothing and returns the same id. That is what
 * makes a retried API request safe: the retry carries the same id.
 */
export function createObject(
  doc: Y.Doc,
  input: CreateObjectInput,
  actor: Actor,
  id: string = crypto.randomUUID(),
): string {
  const objects = objectsOf(doc);
  if (objects.has(id)) return id;
  const now = new Date().toISOString();
  // Frames are containers, so they start underneath what they hold.
  const z = input.type === "frame" ? 0 : topZ(doc) + 1;
  doc.transact(() => {
    const map = new Y.Map<unknown>();
    map.set("type", input.type);
    map.set("x", input.x);
    map.set("y", input.y);
    map.set("w", input.w ?? DEFAULT_SIZE[input.type].w);
    map.set("h", input.h ?? DEFAULT_SIZE[input.type].h);
    map.set("z", z);
    map.set("text", new Y.Text(input.text ?? ""));
    map.set("style", new Y.Map(Object.entries(input.style ?? {})));
    map.set("metadata", new Y.Map(Object.entries({ authorName: actor.name, ...input.metadata })));
    map.set("createdAt", now);
    map.set("updatedAt", now);
    map.set("createdBy", actor.id);
    objects.set(id, map);
  });
  return id;
}

/**
 * Changes a Y.Text by its difference to `next`, keeping the common start and end. Replacing
 * the whole text instead would delete letters that somebody else is typing right now.
 */
export function replaceText(target: Y.Text, next: string) {
  const current = target.toString();
  if (current === next) return;
  let start = 0;
  const shortest = Math.min(current.length, next.length);
  while (start < shortest && current[start] === next[start]) start++;
  let end = 0;
  while (
    end < shortest - start &&
    current[current.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end++;
  }
  // Never cut an emoji (a surrogate pair) in half: Yjs would store a broken character.
  const isLowSurrogate = (c: string | undefined) => c !== undefined && /[\uDC00-\uDFFF]/.test(c);
  if (isLowSurrogate(current[start]) || isLowSurrogate(next[start])) start = Math.max(0, start - 1);
  if (
    end > 0 &&
    (isLowSurrogate(current[current.length - end]) || isLowSurrogate(next[next.length - end]))
  ) {
    end--;
  }
  const removed = current.length - end - start;
  const inserted = next.slice(start, next.length - end);
  if (removed > 0) target.delete(start, removed);
  if (inserted) target.insert(start, inserted);
}

export function updateObject(doc: Y.Doc, id: string, patch: PatchObjectInput) {
  const map = getObjectMap(doc, id);
  const type = map.get("type") as ObjectType;
  if (patch.type !== undefined && patch.type !== type) {
    throw new InvalidObjectError(`The type of an object can't be changed (it is "${type}")`);
  }
  const badKey = invalidSizeKey(patch, type);
  if (badKey) throw new InvalidObjectError(`${badKey} must be greater than 0`);

  doc.transact(() => {
    mergeInto(map, { x: patch.x, y: patch.y, w: patch.w, h: patch.h, z: patch.z });
    if (patch.style) mergeInto(childMap(map, "style"), patch.style);
    if (patch.metadata) mergeInto(childMap(map, "metadata"), patch.metadata);
    if (patch.text !== undefined) {
      const text = map.get("text");
      if (text instanceof Y.Text) replaceText(text, patch.text);
      else map.set("text", new Y.Text(patch.text));
    }
    map.set("updatedAt", new Date().toISOString());
  });
}

/**
 * Deletes objects together with the connectors attached to them.
 *
 * If somebody is editing one of them at that moment, the deletion wins: their edit lands
 * inside a map that is no longer part of the document. That is Yjs's rule for nested
 * types, and it means a deleted object never comes back half-filled.
 */
export function deleteObjects(doc: Y.Doc, ids: readonly string[]) {
  const objects = objectsOf(doc);
  const doomed = new Set(ids.filter((id) => objects.has(id)));
  if (doomed.size === 0) return;
  doc.transact(() => {
    objects.forEach((map, id) => {
      const metadata = map.get("metadata");
      if (map.get("type") !== "connector" || !(metadata instanceof Y.Map)) return;
      if (
        doomed.has(metadata.get("sourceId") as string) ||
        doomed.has(metadata.get("targetId") as string)
      ) {
        doomed.add(id);
      }
    });
    for (const id of doomed) objects.delete(id);
  });
}

export function deleteObject(doc: Y.Doc, id: string) {
  getObjectMap(doc, id);
  deleteObjects(doc, [id]);
}

export function getTitle(doc: Y.Doc): string | null {
  const title = metaOf(doc).get("title");
  return typeof title === "string" && title.trim() ? title.slice(0, 120) : null;
}

export function setTitle(doc: Y.Doc, title: string) {
  if (metaOf(doc).get("title") === title) return;
  doc.transact(() => metaOf(doc).set("title", title));
}

export function readComments(doc: Y.Doc): BoardComment[] {
  return [...commentsOf(doc).values()]
    .filter((c) => typeof c?.id === "string" && typeof c.text === "string")
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
}

export function addComment(doc: Y.Doc, input: CreateCommentInput, actor: Actor): BoardComment {
  const comment: BoardComment = {
    id: crypto.randomUUID(),
    objectId: input.objectId,
    text: input.text,
    authorId: actor.id,
    authorName: actor.name,
    createdAt: new Date().toISOString(),
    resolved: false,
  };
  doc.transact(() => commentsOf(doc).set(comment.id, comment));
  return comment;
}

export function setCommentResolved(doc: Y.Doc, id: string, resolved: boolean) {
  const comment = commentsOf(doc).get(id);
  if (!comment) throw new ObjectNotFoundError(id);
  doc.transact(() => commentsOf(doc).set(id, { ...comment, resolved }));
}

export function deleteComment(doc: Y.Doc, id: string) {
  doc.transact(() => commentsOf(doc).delete(id));
}
