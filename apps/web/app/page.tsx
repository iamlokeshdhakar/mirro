import Image from "next/image";
import Link from "next/link";
import { FACILITATOR } from "@/components/landing/facilitator";
import preview from "@/components/landing/preview.webp";
import { SyncDemo } from "@/components/landing/sync-demo";
import { Logo } from "@/components/logo";
import { buttonVariants } from "@/components/ui/button";
import { WakeServer } from "@/components/waking-notice";
import { cn } from "@/lib/utils";

const FEATURES = [
  {
    title: "Works without a connection",
    text: "Open a board once and it stays on your device. Edit it on the train, close the tab, come back. Your changes merge when you're online again.",
  },
  {
    title: "Everything you need to think",
    text: "Sticky notes, shapes, text, connectors that stay attached, and frames that carry what is inside. On a canvas without an edge.",
  },
  {
    title: "The right role for everyone",
    text: "Owners manage, editors edit, commenters comment, viewers watch. The server checks each change, whichever way it comes in.",
  },
  {
    title: "You see who is there",
    text: "Names, cursors and selections, live. Comments sit next to the object they are about.",
  },
];

const wide = "mx-auto w-full max-w-6xl px-5 sm:px-8";
const heading = "text-3xl font-semibold tracking-tight text-balance sm:text-4xl";

export default function LandingPage() {
  return (
    <>
      <WakeServer />
      <header className={cn(wide, "flex items-center justify-between py-5")}>
        <Logo className="text-lg" />
        <nav className="flex items-center gap-2">
          <Link
            className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "px-3")}
            href="/login"
          >
            Sign in
          </Link>
          <Link className={cn(buttonVariants({ size: "lg" }), "px-4")} href="/dashboard">
            Open workspace
          </Link>
        </nav>
      </header>

      <main>
        <section className={cn(wide, "pt-12 sm:pt-20")}>
          <h1 className="max-w-3xl text-5xl leading-[1.02] font-semibold tracking-tighter text-balance sm:text-7xl">
            One board. The same on every screen.
          </h1>
          <p className="mt-6 max-w-xl text-lg text-pretty text-muted-foreground">
            Mirro is an infinite whiteboard for retros, brainstorms and system design. Everybody
            edits at once, and an AI facilitator helps you make sense of the result.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Link className={cn(buttonVariants(), "h-11 px-5 text-base")} href="/login">
              Get started
            </Link>
            <p className="text-sm text-muted-foreground">You can look around as a guest first.</p>
          </div>
          <Image
            src={preview}
            alt="A Mirro board with a sprint retrospective: sticky notes in two frames, and the cursors of two other people"
            priority
            sizes="(min-width: 1152px) 1088px, 100vw"
            className="mt-14 h-auto w-full rounded-xl border shadow-2xl shadow-primary/10"
          />
        </section>

        <section className="mt-24 bg-[oklch(0.31_0.05_190)] py-16 text-white sm:mt-32 sm:py-24">
          <div className={wide}>
            <h2 className={heading}>Two people, one of them offline. Try it.</h2>
            <p className="mt-4 mb-10 max-w-2xl text-pretty text-white/75">
              Both screens below run in this page, on the same sync library as the real boards.
              Every screen holds the whole board, so nobody waits for anybody. When two copies meet,
              they exchange what the other one is missing.
            </p>
            <SyncDemo />
          </div>
        </section>

        <section className={cn(wide, "py-20 sm:py-28")}>
          <h2 className={heading}>A facilitator that asks before it touches</h2>
          <p className="mt-4 max-w-2xl text-pretty text-muted-foreground">
            The AI reads the board and makes a proposal. Nothing on the board changes until someone
            presses Apply, and undo takes it back.
          </p>
          <ul className="mt-10 grid gap-x-8 gap-y-10 md:grid-cols-3">
            {FACILITATOR.map(({ title, text, drawing }) => (
              <li key={title}>
                <div className="dot-grid rounded-xl border bg-canvas p-5">{drawing}</div>
                <h3 className="mt-4 font-medium">{title}</h3>
                <p className="mt-1.5 text-sm text-pretty text-muted-foreground">{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="border-t bg-card py-20 sm:py-28">
          <div className={cn(wide, "grid gap-10 lg:grid-cols-[1fr_2fr]")}>
            <h2 className={heading}>Made for the whole team</h2>
            <dl className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
              {FEATURES.map(({ title, text }) => (
                <div key={title}>
                  <dt className="font-medium">{title}</dt>
                  <dd className="mt-1.5 text-sm text-pretty text-muted-foreground">{text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </main>

      <footer className="border-t">
        <div
          className={cn(
            wide,
            "flex flex-wrap items-center justify-between gap-4 py-8 text-sm text-muted-foreground",
          )}
        >
          <Logo className="text-foreground" />
          <a
            className="hover:text-foreground hover:underline"
            href="https://github.com/iamlokeshdhakar/mirro"
          >
            Source code
          </a>
        </div>
      </footer>
    </>
  );
}
