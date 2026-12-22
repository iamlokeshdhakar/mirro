"use client";

import { Cloud, CloudOff, Wifi, WifiOff } from "lucide-react";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import * as Y from "yjs";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Side = 0 | 1;
interface Note {
  id: string;
  text: string;
  color: string;
  /** Top left corner, in percent of the board. */
  x: number;
  y: number;
}

const NOTES: Note[] = [
  { id: "a", text: "Ship on Fridays?", color: "#FDE68A", x: 7, y: 12 },
  { id: "b", text: "Tests are slow", color: "#FBCFE8", x: 38, y: 48 },
  { id: "c", text: "Pairing helped", color: "#BBF7D0", x: 68, y: 14 },
];
const NOTE_WIDTH = 25;
const NOTE_HEIGHT = 32;
const clamp = (value: number, max: number) => Math.max(1, Math.min(max, value));

/**
 * Two real Yjs documents, joined the way two browsers are. While the link is cut, each side
 * collects its own changes. Afterwards they exchange what the other is missing.
 */
class TwoScreens {
  private readonly docs = [new Y.Doc(), new Y.Doc()] as const;
  private linked = true;
  /** Changes made on each side since the link was cut. */
  readonly waiting: [number, number] = [0, 0];

  constructor(onChange: () => void) {
    this.docs[0].transact(() =>
      NOTES.forEach((n) => this.notes(0).set(n.id, new Y.Map(Object.entries(n)))),
    );
    Y.applyUpdate(this.docs[1], Y.encodeStateAsUpdate(this.docs[0]));
    this.docs.forEach((doc, side) =>
      doc.on("update", (update: Uint8Array, origin: unknown) => {
        if (origin !== "sync") {
          if (this.linked) Y.applyUpdate(this.docs[1 - side]!, update, "sync");
          else this.waiting[side as Side]++;
        }
        onChange();
      }),
    );
  }

  private notes = (side: Side) => this.docs[side].getMap<Y.Map<unknown>>("notes");

  read = (side: Side) => [...this.notes(side).values()].map((n) => n.toJSON() as Note);

  move(side: Side, id: string, x: number, y: number) {
    const note = this.notes(side).get(id)!;
    this.docs[side].transact(() => {
      note.set("x", clamp(x, 99 - NOTE_WIDTH));
      note.set("y", clamp(y, 99 - NOTE_HEIGHT));
    });
  }

  setLinked(linked: boolean) {
    this.linked = linked;
    if (!linked) return;
    const [a, b] = this.docs;
    const forB = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)), "sync");
    Y.applyUpdate(b, forB, "sync");
    this.waiting.fill(0);
  }
}

export function SyncDemo() {
  const [screens, setScreens] = useState<TwoScreens | null>(null);
  const [online, setOnline] = useState(true);
  const [, redraw] = useState(0);

  // Made at the first touch, so the page itself stays static.
  const open = () => {
    if (screens) return screens;
    const created = new TwoScreens(() => redraw((n) => n + 1));
    setScreens(created);
    return created;
  };
  const toggle = () => {
    open().setLinked(!online);
    setOnline(!online);
  };

  return (
    <div>
      <div className="grid gap-4 md:grid-cols-2">
        {(["Ana's screen", "Ben's laptop"] as const).map((name, i) => {
          const side = i as Side;
          return (
            <Screen
              key={name}
              name={name}
              offline={side === 1 && !online}
              waiting={screens?.waiting[side] ?? 0}
              notes={screens?.read(side) ?? NOTES}
              onMove={(id, x, y) => open().move(side, id, x, y)}
            />
          );
        })}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        <Button variant="secondary" size="lg" className="h-10 px-4" onClick={toggle}>
          {online ? <WifiOff /> : <Wifi />}
          {online ? "Take Ben offline" : "Bring Ben back online"}
        </Button>
        <p className="text-sm text-white/75">
          {online
            ? "Drag a note. The other screen follows."
            : "Move notes on both screens, then bring Ben back."}
        </p>
      </div>
    </div>
  );
}

function Screen({
  name,
  offline,
  waiting,
  notes,
  onMove,
}: {
  name: string;
  offline: boolean;
  waiting: number;
  notes: Note[];
  onMove: (id: string, x: number, y: number) => void;
}) {
  const drag = (note: Note) => (event: PointerEvent<HTMLButtonElement>) => {
    const target = event.currentTarget;
    const board = target.parentElement!.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    target.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) =>
      onMove(
        note.id,
        note.x + ((e.clientX - start.x) / board.width) * 100,
        note.y + ((e.clientY - start.y) / board.height) * 100,
      );
    target.addEventListener("pointermove", move);
    target.addEventListener("lostpointercapture", () =>
      target.removeEventListener("pointermove", move),
    );
  };
  const keys = (note: Note) => (event: KeyboardEvent) => {
    const step = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] }[
      event.key
    ];
    if (!step) return;
    event.preventDefault();
    onMove(note.id, note.x + step[0]!, note.y + step[1]!);
  };

  return (
    <section
      aria-label={name}
      className="overflow-hidden rounded-xl bg-card text-card-foreground shadow-xl"
    >
      <header className="flex items-center justify-between border-b px-4 py-2.5 text-sm">
        <span className="font-medium">{name}</span>
        <span
          role="status"
          className={cn(
            "flex items-center gap-1.5 text-xs text-muted-foreground",
            offline && "text-destructive",
          )}
        >
          {offline ? <CloudOff className="size-3.5" /> : <Cloud className="size-3.5" />}
          {offline ? (waiting > 0 ? "Offline, changes are kept" : "Offline") : "Synced"}
        </span>
      </header>
      <div className="dot-grid relative aspect-[16/10] bg-canvas">
        {notes.map((note) => (
          <button
            key={note.id}
            type="button"
            aria-label={`${note.text}. Move with the arrow keys.`}
            onPointerDown={drag(note)}
            onKeyDown={keys(note)}
            className="absolute flex cursor-grab touch-none items-center justify-center rounded-md border border-black/5 p-1 text-center text-[clamp(0.7rem,1.3vw,0.9rem)] leading-tight text-[#1C2B2D] shadow-sm outline-none select-none focus-visible:ring-3 focus-visible:ring-ring active:cursor-grabbing active:shadow-md"
            style={{
              left: `${note.x}%`,
              top: `${note.y}%`,
              width: `${NOTE_WIDTH}%`,
              height: `${NOTE_HEIGHT}%`,
              background: note.color,
            }}
          >
            {note.text}
          </button>
        ))}
      </div>
    </section>
  );
}
