import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { formatMoment } from "../lib/format";
import { useAutosave } from "../lib/useAutosave";
import { Button } from "../ui/Button";
import { SaveStatus } from "../ui/SaveStatus";
import { TextArea } from "./ItemFields";
import {
  kindLabel,
  statusLabel,
  tidelineCardClass,
  tidelinePrimaryButtonClass,
  tidelineSecondaryButtonClass,
  type TrackerItem,
  type TrackerKind,
  type TrackerStatus,
} from "./shared";
import { AttachmentList, FilePicker, uploadFiles, type TrackerAttachment } from "./Attachments";

// The comments and the history of a tracker item, in one list by time (#303, #314). A super user adds
// a comment at the bottom, with files (#304), and edits their own comments. Nobody deletes a
// comment.

type Entry = components["schemas"]["TrackerTimelineEntry"];
type Change = components["schemas"]["TrackerChange"];

const FIELD_LABELS: Record<string, string> = {
  kind: "the kind", status: "the status", duplicateOf: "the duplicate", priority: "the priority", areas: "the areas",
  verified: "the verified label", partlyBuilt: "the partly built label", title: "the title", whatItDoes: "What it does",
  howItDoesIt: "How it does it", whatHappened: "What happened", whatShouldHaveHappened: "What should have happened",
  stepsToRecreate: "Steps to recreate it", municipality: "the municipality", pageUrl: "the page address",
};

/** The long text fields: the history shows the text before and after on request. */
const LONG = new Set(["whatItDoes", "howItDoesIt", "whatHappened", "whatShouldHaveHappened", "stepsToRecreate"]);

function word(field: string, v: string): string {
  if (!v) return "none";
  switch (field) {
    case "status": return statusLabel(v as TrackerStatus);
    case "kind": return kindLabel(v as TrackerKind);
    case "duplicateOf": return `item ${v}`;
    case "verified":
    case "partlyBuilt": return v === "true" ? "on" : "off";
    default: return v;
  }
}

function ChangeLine({ c }: { c: Change }) {
  const label = FIELD_LABELS[c.field] ?? c.field;
  if (LONG.has(c.field)) {
    return (
      <li>
        changed {label}
        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-tideline-muted hover:text-tideline-abyss">Show the change</summary>
          <div className="mt-1 grid gap-2 text-xs sm:grid-cols-2">
            <div><span className="font-medium text-tideline-slate">Before</span><p className="whitespace-pre-wrap text-tideline-slate">{c.from || "none"}</p></div>
            <div><span className="font-medium text-tideline-slate">After</span><p className="whitespace-pre-wrap text-tideline-abyss">{c.to || "none"}</p></div>
          </div>
        </details>
      </li>
    );
  }
  return <li>changed {label} from <b className="font-medium text-tideline-abyss">{word(c.field, c.from)}</b> to <b className="font-medium text-tideline-abyss">{word(c.field, c.to)}</b></li>;
}

function EventEntry({ e }: { e: Entry }) {
  let what: ReactNode;
  if (e.type === "created") what = "filed this item";
  else if (e.type === "imported") what = <>imported this item from <span className="font-medium text-tideline-abyss">{e.changes[0]?.to}</span></>;
  else if (e.type === "link_added") what = <>added the link <a className="tideline-mono break-all text-tideline-abyss underline decoration-tideline-line underline-offset-2 hover:text-tideline-magenta" href={e.changes[0]?.to} target="_blank" rel="noreferrer">{e.changes[0]?.to.replace("https://github.com/", "")}</a></>;
  else if (e.type === "link_removed") what = <>removed the link <span className="tideline-mono break-all">{e.changes[0]?.from.replace("https://github.com/", "")}</span></>;
  else if (e.type === "github_issue_created") what = <>created GitHub issue <a className="tideline-mono break-all text-tideline-abyss underline decoration-tideline-line underline-offset-2 hover:text-tideline-magenta" href={e.changes[0]?.to} target="_blank" rel="noreferrer">{e.changes[0]?.to.replace("https://github.com/", "")}</a></>;
  else if (e.type === "github_issue_linked") what = <>linked GitHub issue <a className="tideline-mono break-all text-tideline-abyss underline decoration-tideline-line underline-offset-2 hover:text-tideline-magenta" href={e.changes[0]?.to} target="_blank" rel="noreferrer">{e.changes[0]?.to.replace("https://github.com/", "")}</a></>;
  else if (e.type === "github_issue_unlinked") what = <>unlinked GitHub issue <span className="tideline-mono break-all">{e.changes[0]?.from.replace("https://github.com/", "")}</span></>;
  else if (e.type === "file_added") what = <>added the file <span className="break-all font-medium text-tideline-abyss">{e.changes[0]?.to}</span></>;
  else if (e.type === "file_removed") what = <>removed the file <span className="break-all">{e.changes[0]?.from}</span></>;
  else what = <ul className="list-none">{e.changes.map((c) => <ChangeLine key={c.field} c={c} />)}</ul>;
  return (
    <li className="py-2 text-sm text-tideline-slate">
      <div className="flex flex-wrap gap-x-1">
        <span className="font-medium text-tideline-abyss">{e.actorName}</span>
        {e.type !== "changed" && <span>{what}</span>}
        <span className="tideline-tabular text-xs text-tideline-muted">· {formatMoment(e.at)}</span>
      </div>
      {e.type === "changed" && <div className="mt-0.5">{what}</div>}
    </li>
  );
}

function CommentEntry({ e, number, files, onChanged, onItemChanged }: {
  e: Entry; number: number; files: TrackerAttachment[]; onChanged: (tl: Entry[]) => void; onItemChanged: (it: TrackerItem) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(e.body ?? "");
  const textRef = useRef(e.body ?? "");
  const savedTextRef = useRef(e.body ?? "");
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!editing) {
      const body = e.body ?? "";
      savedTextRef.current = body;
      textRef.current = body;
      setText(body);
    }
  }, [e.body, editing]);

  const validateComment = useCallback((): boolean => {
    if (!textRef.current.trim()) {
      setError("Write the comment.");
      return false;
    }
    return true;
  }, []);

  const saveComment = useCallback(async () => {
    const snapshot = textRef.current;
    if (snapshot === savedTextRef.current) return { ok: true };
    setError(undefined);
    try {
      const res = await api.PUT("/admin/tracker/items/{number}/comments/{commentId}", {
        params: { path: { number, commentId: e.id } },
        body: { body: snapshot },
      });
      if (!res.response.ok || !res.data) {
        const msg = serverMessage(res.error) ?? "Could not save comment.";
        if (serverField(res.error) === "body") {
          setError(msg);
          return { ok: false, error: "Could not save comment." };
        }
        return { ok: false, error: msg };
      }
      savedTextRef.current = snapshot;
      onChanged(res.data);
      return { ok: true };
    } catch {
      return { ok: false, error: "Could not save comment." };
    }
  }, [e.id, number, onChanged]);

  const autosave = useAutosave({
    save: saveComment,
    validate: validateComment,
    enabled: editing,
  });

  function startEdit() {
    const body = e.body ?? "";
    textRef.current = body;
    savedTextRef.current = body;
    setText(body);
    setError(undefined);
    autosave.reset();
    setEditing(true);
  }

  async function handleDone() {
    const ok = await autosave.flush();
    if (ok) {
      setEditing(false);
    }
  }

  return (
    <li className="py-3">
      <article aria-label={`Comment by ${e.actorName}`} className="rounded-lg border border-tideline-line bg-tideline-deep px-3 py-2">
        <div className="mb-1 flex flex-wrap items-center gap-x-2 text-xs text-tideline-muted">
          <span className="font-medium text-tideline-abyss">{e.actorName}</span>
          <span className="tideline-tabular">{formatMoment(e.at)}</span>
          {e.editedAt && <span title={`Edited ${formatMoment(e.editedAt)}`}>(edited)</span>}
          {e.mine && !editing && (
            <Button type="button" size="sm" variant="secondary" className={`ml-auto ${tidelineSecondaryButtonClass}`} onClick={startEdit}>
              Edit <span className="sr-only">your comment</span>
            </Button>
          )}
        </div>
        {editing ? (
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              void autosave.flush();
            }}
            aria-label="Edit the comment"
          >
            <TextArea
              label="Your comment"
              value={text}
              onChange={(v) => {
                textRef.current = v;
                setText(v);
                if (!v.trim()) {
                  setError("Write the comment.");
                  if (autosave.status === "saved" || autosave.status === "pending") {
                    autosave.reset();
                  }
                } else {
                  setError(undefined);
                  autosave.schedule();
                }
              }}
              onBlur={() => void autosave.flush()}
              error={error}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" className={tidelinePrimaryButtonClass} onClick={() => void handleDone()}>Done</Button>
              <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
            </div>
          </form>
        ) : (
          <p className="whitespace-pre-wrap text-sm text-tideline-abyss">{e.body}</p>
        )}
        <AttachmentList number={number} files={files} onChanged={onItemChanged} />
      </article>
    </li>
  );
}

/** The timeline of one item. It loads again when the item changes (its updatedAt). */
export function Timeline({ item, onItemChanged }: { item: TrackerItem; onItemChanged: (it: TrackerItem) => void }) {
  const { number, updatedAt: version } = item;
  const flash = useFlash();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/tracker/items/{number}/timeline", { params: { path: { number } } });
    if (data) setEntries(data);
  }, [number]);

  useEffect(() => {
    void load();
  }, [load, version]);

  async function add(ev: FormEvent) {
    ev.preventDefault();
    if (!text.trim()) {
      setError("Write the comment.");
      return;
    }
    setBusy(true);
    const res = await apiCall(() => api.POST("/admin/tracker/items/{number}/comments", { params: { path: { number } }, body: { body: text } }), {
      flash,
      onError: (_s, err) => {
        if (serverField(err) === "body") {
          setError(serverMessage(err));
          return true;
        }
        return false;
      },
    });
    const tl = res.data;
    if (res.response.ok && tl) {
      setText("");
      setEntries(tl);
      // The files go with the new comment: the last comment of the viewer.
      const mine = tl.filter((en) => en.type === "comment" && en.mine).at(-1);
      if (files.length > 0 && mine) {
        const { item: next, errors } = await uploadFiles(number, files, mine.id);
        if (next) onItemChanged(next);
        if (errors.length) flash.error(`Comment added, but a file was not attached. ${errors.join(" ")}`);
        else flash.success("Comment added.");
      } else {
        flash.success("Comment added.");
      }
      setFiles([]);
    }
    setBusy(false);
  }

  return (
    <section aria-label="Comments and history" className={`${tidelineCardClass} p-5`}>
      <h2 className="mb-2 font-semibold text-tideline-abyss">Comments and history</h2>
      {entries === null ? (
        <p className="text-sm text-tideline-muted">Loading…</p>
      ) : (
        <ol aria-label="Timeline" className="mb-4 divide-y divide-tideline-line">
          {entries.map((e) => e.type === "comment"
            ? <CommentEntry key={e.id} e={e} number={number} files={item.attachments.filter((f) => f.commentId === e.id)}
              onChanged={setEntries} onItemChanged={onItemChanged} />
            : <EventEntry key={e.id} e={e} />)}
        </ol>
      )}
      <form onSubmit={add} aria-label="Add a comment">
        <TextArea label="Add a comment" value={text} onChange={(v) => { setError(undefined); setText(v); }} error={error} />
        <FilePicker files={files} onChange={setFiles} />
        <Button className={tidelinePrimaryButtonClass} disabled={busy}>{busy ? "Adding…" : "Add the comment"}</Button>
      </form>
    </section>
  );
}
