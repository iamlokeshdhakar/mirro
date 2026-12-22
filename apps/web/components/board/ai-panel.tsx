"use client";

import { boundsOf } from "@mirro/crdt";
import type {
  AiJobType,
  AiJobView,
  ClusterResult,
  CreateAiJobInput,
  DiagramResult,
  SummaryResult,
} from "@mirro/schemas";
import { can } from "@mirro/schemas";
import { ArrowLeft, Copy, Download, Group, ListChecks, LoaderCircle, Workflow } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { api, messageOf } from "@/lib/api";
import { linksOf, planClusters, planDiagram, summaryToMarkdown } from "@/lib/board/ai-apply";
import { useUi } from "@/lib/board/ui-store";
import { timeAgo } from "@/lib/time";
import { toast } from "@/lib/toast";
import { useBoard, useCanEdit, useConnection, useObjects, useTitle } from "./board-context";
import { SidePanel } from "./side-panel";

const POLL_MS = 3_000;
const NAMES: Record<AiJobType, string> = {
  cluster: "Group notes",
  diagram: "Diagram",
  summary: "Summary",
};
const isActive = (job: AiJobView) => job.status === "queued" || job.status === "processing";

/**
 * Requests go to a queue, and the answer arrives later. Until then the board stays fully
 * usable. Nothing the AI proposes touches the board before somebody presses "Apply".
 */
export function AiPanel() {
  const { info, connection } = useBoard();
  const role = useConnection((s) => s.role);
  const path = `/api/boards/${info.board.id}/ai-jobs`;
  const [jobs, setJobs] = useState<AiJobView[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setJobs((await api<{ jobs: AiJobView[] }>("GET", path)).jobs);
    } catch {
      // Offline, or the API is restarting. The next notice or poll tries again.
    }
  }, [path]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
    return connection.onAiJob(() => void refresh());
  }, [connection, refresh]);

  // The live connection announces finished jobs. This covers the case that it missed one.
  const waiting = jobs.some(isActive);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, refresh]);

  const request = async (input: Partial<CreateAiJobInput> & { type: AiJobType }) => {
    setError(null);
    try {
      const { job } = await api<{ job: AiJobView }>("POST", path, input);
      setJobs((all) => [job, ...all.filter((j) => j.id !== job.id)]);
      setOpenId(job.id);
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const open = jobs.find((j) => j.id === openId);
  return (
    <SidePanel title="AI facilitator">
      {open ? (
        <>
          <Button variant="ghost" size="sm" className="mb-3 -ml-2" onClick={() => setOpenId(null)}>
            <ArrowLeft /> Back
          </Button>
          <Job job={open} />
        </>
      ) : (
        <>
          {can(role, "board:use-ai") ? (
            <Requests onRequest={request} error={error} />
          ) : (
            <p className="mb-4 text-sm text-muted-foreground">
              Editors and owners can ask the AI facilitator. You can read its results here.
            </p>
          )}
          {jobs.length > 0 && (
            <h3 className="mt-6 mb-1 text-xs font-medium text-muted-foreground">Recent</h3>
          )}
          <ul className="-mx-2">
            {jobs.map((job) => (
              <li key={job.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => setOpenId(job.id)}
                >
                  {isActive(job) && <LoaderCircle className="size-3.5 animate-spin" />}
                  {NAMES[job.type]}
                  <span className="ml-auto text-xs text-muted-foreground">
                    {job.status === "failed"
                      ? "Failed"
                      : isActive(job)
                        ? "Working"
                        : timeAgo(job.createdAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </SidePanel>
  );
}

function Requests({
  onRequest,
  error,
}: {
  onRequest: (input: Partial<CreateAiJobInput> & { type: AiJobType }) => Promise<void>;
  error: string | null;
}) {
  const { connection } = useBoard();
  const objects = useObjects();
  const selection = useUi((s) => s.selection);
  const synced = useConnection((s) => s.synced);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);

  const chosen = selection.map((id) => connection.store.get(id)).filter((o) => o !== undefined);
  const chosenNotes = chosen.filter((o) => o.type === "sticky" && o.text.trim());
  const notes =
    chosenNotes.length > 0
      ? chosenNotes
      : objects.filter((o) => o.type === "sticky" && o.text.trim());
  const scope =
    chosenNotes.length === 0
      ? `all ${notes.length} notes`
      : chosenNotes.length === 1
        ? "the selected note"
        : `the ${notes.length} selected notes`;
  const objectIds = chosenNotes.map((o) => o.id);

  const send = async (input: Parameters<typeof onRequest>[0]) => {
    setBusy(true);
    await onRequest(input);
    setBusy(false);
  };
  // The worker reads the board from the server, so it must have what is on this screen.
  const blocked = busy || !synced;

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {!synced && (
        <p className="text-sm text-muted-foreground">
          The AI facilitator is available once your changes are synced.
        </p>
      )}
      <Action
        icon={<Group />}
        title="Group related notes"
        text={
          notes.length < 2
            ? chosenNotes.length === 1
              ? "Select at least two notes, or none to use the whole board."
              : "Add at least two notes with text first."
            : `Finds themes in ${scope}. You check the groups before anything moves.`
        }
      >
        <Button
          disabled={blocked || notes.length < 2}
          onClick={() => void send({ type: "cluster", objectIds })}
        >
          Group notes
        </Button>
      </Action>
      <Action
        icon={<ListChecks />}
        title="Summarize"
        text={
          notes.length < 1
            ? "Add some notes first."
            : `Themes, decisions and action items from ${chosenNotes.length > 0 ? scope : "the whole board"}.`
        }
      >
        <Button
          disabled={blocked || notes.length < 1}
          onClick={() => void send({ type: "summary", objectIds })}
        >
          Summarize
        </Button>
      </Action>
      <Action
        icon={<Workflow />}
        title="Draw a diagram"
        text={
          chosenNotes.length > 0
            ? `From your description, ${scope}, or both.`
            : "Describe a system or a process, or select some notes."
        }
      >
        <textarea
          aria-label="What should the diagram show?"
          className="mb-2 block min-h-24 w-full rounded-lg border border-input bg-background p-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
          placeholder="A web app that calls an API gateway, an auth service, PostgreSQL, a Redis cache and a background worker"
          maxLength={4_000}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <Button
          disabled={blocked || (!prompt.trim() && objectIds.length === 0)}
          onClick={() => void send({ type: "diagram", prompt, objectIds })}
        >
          Draw diagram
        </Button>
      </Action>
    </div>
  );
}

function Action({
  icon,
  title,
  text,
  children,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border p-3.5">
      <h3 className="flex items-center gap-2 text-sm font-medium [&_svg]:size-4 [&_svg]:text-primary">
        {icon} {title}
      </h3>
      <p className="mt-1 mb-3 text-sm text-muted-foreground">{text}</p>
      {children}
    </section>
  );
}

function Job({ job }: { job: AiJobView }) {
  if (isActive(job)) {
    return (
      <div role="status" className="space-y-3">
        <p className="flex items-center gap-2 text-sm">
          <LoaderCircle className="size-4 animate-spin" />{" "}
          {job.status === "queued" ? "Waiting for a free worker" : "Reading the board"}
        </p>
        <p className="text-sm text-muted-foreground">
          You can keep working. The result will appear here.
        </p>
        {[80, 100, 65].map((w) => (
          <div key={w} className="h-4 animate-pulse rounded bg-muted" style={{ width: `${w}%` }} />
        ))}
      </div>
    );
  }
  if (job.status === "failed" || !job.result) {
    return (
      <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
        {job.error ?? "This request failed. Try again."}
      </p>
    );
  }
  if (job.type === "cluster") return <Clusters result={job.result as ClusterResult} />;
  if (job.type === "diagram")
    return <Diagram result={job.result as DiagramResult} jobId={job.id} />;
  return <Summary result={job.result as SummaryResult} />;
}

function Clusters({ result }: { result: ClusterResult }) {
  const { controller, connection } = useBoard();
  const canEdit = useCanEdit();
  useObjects();
  const [arrange, setArrange] = useState(true);
  const [recolor, setRecolor] = useState(true);
  const apply = () => {
    const { frames, patches } = planClusters(result, connection.store.getAll(), {
      arrange,
      recolor,
    });
    controller.updateMany(patches, frames);
    controller.select(patches.map((p) => p.id));
    controller.fit(patches.map((p) => p.id));
    toast("Groups applied. Undo brings the notes back.");
  };
  if (result.clusters.length === 0)
    return <p className="text-sm text-muted-foreground">These notes have no themes in common.</p>;
  return (
    <div className="space-y-4">
      <ul className="space-y-3">
        {result.clusters.map((c, i) => (
          <li key={i} className="rounded-xl border p-3">
            <button
              type="button"
              className="flex items-center gap-2 text-left text-sm font-medium hover:underline"
              onClick={() =>
                controller.select(c.objectIds.filter((id) => connection.store.get(id)))
              }
            >
              <span
                className="size-3.5 shrink-0 rounded border border-black/10"
                style={{ background: c.suggestedColor }}
              />
              {c.title}{" "}
              <span className="font-normal text-muted-foreground">{c.objectIds.length}</span>
            </button>
            <p className="mt-1 text-sm text-muted-foreground">{c.summary}</p>
            <NoteList ids={c.objectIds} />
          </li>
        ))}
      </ul>
      {result.unassignedObjectIds.length > 0 && (
        <div className="text-sm text-muted-foreground">
          Left as they are: <NoteList ids={result.unassignedObjectIds} />
        </div>
      )}
      {canEdit && (
        <div className="sticky bottom-0 space-y-2 border-t bg-card pt-3">
          <Check label="Move the notes into frames" checked={arrange} onChange={setArrange} />
          <Check label="Color each group" checked={recolor} onChange={setRecolor} />
          <Button className="w-full" size="lg" disabled={!arrange && !recolor} onClick={apply}>
            Apply to the board
          </Button>
        </div>
      )}
    </div>
  );
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="size-4 accent-primary"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />{" "}
      {label}
    </label>
  );
}

/** Links from a result back to the notes it is based on. */
function NoteList({ ids }: { ids: string[] }) {
  const { controller, connection } = useBoard();
  const notes = ids.map((id) => connection.store.get(id)).filter((o) => o !== undefined);
  if (notes.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-1">
      {notes.map((o) => (
        <li key={o.id} className="max-w-full">
          <button
            type="button"
            className="block max-w-full truncate rounded-md bg-muted px-1.5 py-0.5 text-xs hover:bg-accent"
            onClick={() => {
              controller.select([o.id]);
              controller.centerOn({ x: o.x + o.w / 2, y: o.y + o.h / 2 });
            }}
          >
            {o.text || o.type}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Diagram({ result, jobId }: { result: DiagramResult; jobId: string }) {
  const { controller, connection } = useBoard();
  const canEdit = useCanEdit();
  const bounds = boundsOf(result.nodes)!;
  const byId = new Map(result.nodes.map((n) => [n.id, n]));
  const middle = (id: string) => {
    const n = byId.get(id)!;
    return { x: n.x + n.w / 2, y: n.y + n.h / 2 };
  };
  const apply = () => {
    const plan = planDiagram(result, connection.store.getAll(), jobId);
    controller.insert(plan);
    controller.fit(plan.map((p) => p.id));
    toast("Diagram added. Every part can be edited.");
  };
  return (
    <div className="space-y-4">
      <svg
        role="img"
        aria-label={`Preview: ${result.nodes.map((n) => n.label).join(", ")}`}
        viewBox={`${bounds.x - 20} ${bounds.y - 20} ${bounds.w + 40} ${bounds.h + 40}`}
        className="max-h-96 w-full rounded-xl border bg-canvas"
      >
        {result.edges.map((e) => {
          const [a, b] = [middle(e.source), middle(e.target)];
          return (
            <line
              key={e.id}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="var(--muted-foreground)"
              strokeWidth={2}
            />
          );
        })}
        {result.nodes.map((n) => (
          <g key={n.id}>
            {n.type === "ellipse" ? (
              <ellipse
                cx={n.x + n.w / 2}
                cy={n.y + n.h / 2}
                rx={n.w / 2}
                ry={n.h / 2}
                fill="white"
                stroke="var(--foreground)"
                strokeWidth={2}
              />
            ) : (
              <rect
                x={n.x}
                y={n.y}
                width={n.w}
                height={n.h}
                rx={8}
                fill="white"
                stroke="var(--foreground)"
                strokeWidth={2}
              />
            )}
            <foreignObject x={n.x} y={n.y} width={n.w} height={n.h}>
              <div className="flex h-full items-center justify-center overflow-hidden p-2 text-center text-[16px] leading-tight">
                {n.label}
              </div>
            </foreignObject>
          </g>
        ))}
      </svg>
      <p className="text-sm text-muted-foreground">
        {result.nodes.length} shapes and {linksOf(result).length} connectors.
      </p>
      {canEdit && (
        <Button className="w-full" size="lg" onClick={apply}>
          Add to the board
        </Button>
      )}
    </div>
  );
}

function Summary({ result }: { result: SummaryResult }) {
  const title = useTitle();
  const copy = () =>
    navigator.clipboard.writeText(summaryToMarkdown(title, result)).then(
      () => toast("Summary copied"),
      () => toast("Your browser blocked the clipboard. Use Download.", "error"),
    );
  const download = () => {
    const url = URL.createObjectURL(
      new Blob([summaryToMarkdown(title, result)], { type: "text/markdown" }),
    );
    const link = Object.assign(document.createElement("a"), {
      href: url,
      download: `${title.replace(/[^\p{L}\p{N}]+/gu, "-")}-summary.md`,
    });
    link.click();
    URL.revokeObjectURL(url);
  };
  const lists: [string, string[], string?][] = [
    ["Decisions on the board", result.decisions, "The notes don't state a decision."],
    ["Observations", result.observations],
    ["Open questions", result.openQuestions],
    ["Blockers", result.blockers],
  ];
  return (
    <div className="space-y-5 text-sm">
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => void copy()}>
          <Copy /> Copy
        </Button>
        <Button variant="outline" size="sm" onClick={download}>
          <Download /> Download
        </Button>
      </div>
      <p>{result.summary}</p>
      {result.themes.length > 0 && (
        <Section title="Themes">
          <ul className="space-y-3">
            {result.themes.map((t, i) => (
              <li key={i}>
                <p className="font-medium">{t.title}</p>
                <p className="text-muted-foreground">{t.description}</p>
                <NoteList ids={t.sourceIds} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      {result.actionItems.length > 0 && (
        <Section title="Action items">
          <ul className="space-y-3">
            {result.actionItems.map((a, i) => (
              <li key={i}>
                <p>{a.task}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {a.priority} priority · {a.owner ?? "no owner named"}
                  {a.origin === "suggested" && (
                    <span className="ml-1.5 rounded bg-accent px-1.5 py-0.5 text-accent-foreground">
                      AI suggestion
                    </span>
                  )}
                </p>
                <NoteList ids={a.sourceIds} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      {lists.map(([heading, items, empty]) =>
        items.length > 0 || empty ? (
          <Section key={heading} title={heading}>
            {items.length > 0 ? (
              <ul className="list-disc space-y-1 pl-4">
                {items.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">{empty}</p>
            )}
          </Section>
        ) : null,
      )}
    </div>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h3 className="mb-1.5 font-semibold">{title}</h3>
    {children}
  </section>
);
