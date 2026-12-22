import * as Y from "yjs";

export interface StoredUpdate {
  id: bigint;
  data: Uint8Array;
}

export interface Recovered {
  doc: Y.Doc;
  /** Updates that could not be decoded. They are skipped, reported and never deleted. */
  corruptIds: bigint[];
  /** True when an update refers to an earlier one that is missing. */
  hasGaps: boolean;
}

/**
 * Rebuilds a document from a snapshot and the updates saved after it.
 *
 * The order of the updates doesn't matter, and applying one that the snapshot already
 * contains does nothing: Yjs identifies every change by (client, clock) and skips the ones
 * it has. Recovery relies on this, because a crash between writing a snapshot and deleting
 * the old updates leaves both behind.
 */
export function recoverDocument(
  snapshot: Uint8Array | null,
  updates: readonly StoredUpdate[],
): Recovered {
  const doc = new Y.Doc();
  const corruptIds: bigint[] = [];
  if (snapshot) Y.applyUpdate(doc, snapshot);
  for (const update of updates) {
    try {
      // Decoding first keeps a broken update from being applied halfway.
      Y.decodeUpdate(update.data);
      Y.applyUpdate(doc, update.data);
    } catch {
      corruptIds.push(update.id);
    }
  }
  return { doc, corruptIds, hasGaps: doc.store.pendingStructs !== null };
}

/** True when both hold exactly the same changes and deletions. */
export function sameState(a: Uint8Array, b: Uint8Array): boolean {
  // Diffing each against the other leaves nothing new on either side.
  const newIn = (update: Uint8Array, base: Uint8Array) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, base);
    let changed = false;
    doc.on("update", () => (changed = true));
    Y.applyUpdate(doc, update);
    doc.destroy();
    return changed;
  };
  return !newIn(a, b) && !newIn(b, a);
}
