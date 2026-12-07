import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { FieldError, useFormErrors } from "../lib/formErrors";
import { formatMoment } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { SaveButton } from "../ui/SaveButton";
import { TextField } from "../ui/TextField";
import { ItemFields, draftBody, draftErrors, draftOf, useMunicipalities, type ItemDraft } from "./ItemFields";
import { Timeline } from "./Timeline";
import { AttachmentList, FilePicker, uploadFiles } from "./Attachments";
import {
  AreaBadges, BOARD_COLUMNS, GitHubStateBadge, KindBadge, PriorityBadge, PullRequestBadge,
  STATUSES, StatusBadge, selectClass, statusLabel,
  type TrackerBoardColumn, type TrackerItem, type TrackerStatus,
} from "./shared";

type Edit = ItemDraft & { status: TrackerStatus; duplicateOf: string; verified: boolean; partlyBuilt: boolean };

const editOf = (it: TrackerItem): Edit => ({
  ...draftOf(it), status: it.status, duplicateOf: it.duplicateOf ? String(it.duplicateOf) : "",
  verified: it.verified, partlyBuilt: it.partlyBuilt,
});

// One tracker item (#301, #353): for a GitHub mirror item, shows the GitHub link, open/closed
// state, assignees, pull requests, and moves the column on GitHub. For a local item, edits in
// place with files, links, comments and history.
export default function TrackerItemPage() {
  usePageTitle("Tracker item");
  const { number } = useParams();
  const n = Number(number);
  const [item, setItem] = useState<TrackerItem | null>(null);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    if (!Number.isInteger(n) || n < 1) {
      setMissing(true);
      return;
    }
    const { data, response } = await api.GET("/admin/tracker/items/{number}", { params: { path: { number: n } } });
    if (data) setItem(data);
    else if (response.status === 404) setMissing(true);
  }, [n]);

  useEffect(() => {
    setItem(null);
    setMissing(false);
    void load();
  }, [load]);

  const back = { to: "/admin/tracker", label: "Tracker" };
  if (missing) {
    return <PageShell title="Item not found" backLink={back}><p className="text-sm text-slate-600">There is no tracker item {number}.</p></PageShell>;
  }
  if (!item) {
    return <PageShell title="Tracker item" backLink={back}><p className="text-sm text-slate-500">Loading…</p></PageShell>;
  }
  const isGitHub = item.source === "github";

  return (
    <PageShell title={`#${item.number} ${item.title}`} backLink={back} maxWidth="max-w-3xl">
      <div className="-mt-1 mb-4 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
        <KindBadge kind={item.kind} />
        <GitHubStateBadge state={item.githubState} />
        <StatusBadge status={item.status} />
        <PriorityBadge priority={item.priority} />
        <AreaBadges areas={item.areas} verified={item.verified} partlyBuilt={item.partlyBuilt} />
        {item.assignees.length > 0 && <span>Assigned to {item.assignees.join(", ")}</span>}
        <span className="ml-1">
          Filed by {item.reporterName} on {formatMoment(item.createdAt)} · changed {formatMoment(item.updatedAt)}
          {item.closedAt ? ` · closed ${formatMoment(item.closedAt)}` : ""}
        </span>
      </div>
      {item.duplicateOf && (
        <p className="mb-4 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">
          A duplicate of <Link className="underline" to={`/admin/tracker/${item.duplicateOf}`}>item {item.duplicateOf}</Link>.
        </p>
      )}
      {isGitHub ? (
        <>
          <GitHubSummary item={item} />
          <GitHubColumnForm key={`${item.number}-${item.status}`} item={item} onMoved={setItem} />
          <GitHubPullRequests item={item} />
          {item.links.length > 0 && <Links item={item} onChanged={setItem} />}
        </>
      ) : (
        <>
          <ItemEditor key={item.number} item={item} onSaved={setItem} />
          <Files item={item} onChanged={setItem} />
          <Links item={item} onChanged={setItem} />
        </>
      )}
      <Timeline item={item} onItemChanged={setItem} />
    </PageShell>
  );
}

function GitHubSummary({ item }: { item: TrackerItem }) {
  return (
    <section aria-label="GitHub issue" className="mb-6 rounded-xl border bg-white p-5 text-sm text-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>The full text and discussion of this issue stay on GitHub.</p>
        {item.githubUrl && (
          <a href={item.githubUrl} target="_blank" rel="noreferrer" className="font-medium text-slate-900 underline">
            Open issue #{item.githubIssueNumber} on GitHub →
          </a>
        )}
      </div>
    </section>
  );
}

function GitHubColumnForm({ item, onMoved }: { item: TrackerItem; onMoved: (it: TrackerItem) => void }) {
  const flash = useFlash();
  const [saved, setSaved] = useState<TrackerBoardColumn>(
    BOARD_COLUMNS.some((c) => c.value === item.status) ? (item.status as TrackerBoardColumn) : "backlog",
  );
  const [column, setColumn] = useState<TrackerBoardColumn>(saved);
  const [busy, setBusy] = useState(false);
  const dirty = column !== saved;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    await apiCall(() => api.PUT("/admin/tracker/items/{number}/column", {
      params: { path: { number: item.number } },
      body: { status: column },
    }), {
      flash,
      success: `Moved to ${statusLabel(column)}.`,
      onSuccess: (next) => {
        if (!next) return;
        const nextCol = BOARD_COLUMNS.some((c) => c.value === next.status) ? (next.status as TrackerBoardColumn) : "backlog";
        setSaved(nextCol);
        setColumn(nextCol);
        onMoved(next);
      },
    });
    setBusy(false);
  }

  return (
    <form onSubmit={submit} aria-label="Move board column" className="mb-6 rounded-xl border bg-white p-5">
      <label className="mb-4 block max-w-xs">
        <span className="mb-1 block text-sm font-medium text-slate-700">Board column</span>
        <select className={selectClass} value={column} onChange={(e) => setColumn(e.target.value as TrackerBoardColumn)}>
          {BOARD_COLUMNS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </label>
      <SaveButton dirty={dirty} busy={busy} />
    </form>
  );
}

function GitHubPullRequests({ item }: { item: TrackerItem }) {
  return (
    <section aria-label="Pull requests" className="mb-6 rounded-xl border bg-white p-5">
      <h2 className="mb-2 font-semibold text-slate-700">GitHub pull requests</h2>
      {item.pullRequests.length === 0 ? (
        <p className="text-sm text-slate-500">No linked pull requests.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {item.pullRequests.map((pr) => (
            <li key={pr.number} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
              <div className="min-w-0">
                <a href={pr.url} target="_blank" rel="noreferrer" className="font-medium text-slate-800 hover:underline">
                  #{pr.number} {pr.title}
                </a>
                <p className="text-xs text-slate-500">{pr.headRef} → {pr.baseRef}{pr.authorLogin ? ` · by ${pr.authorLogin}` : ""}</p>
              </div>
              <PullRequestBadge pr={pr} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ItemEditor({ item, onSaved }: { item: TrackerItem; onSaved: (it: TrackerItem) => void }) {
  const flash = useFlash();
  const fe = useFormErrors();
  const municipalities = useMunicipalities();
  const [saved, setSaved] = useState<Edit>(() => editOf(item));
  const [edit, setEdit] = useState<Edit>(saved);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(edit) !== JSON.stringify(saved);
  const set = <K extends keyof Edit>(field: K, value: Edit[K]) => { fe.clearField(field); setEdit({ ...edit, [field]: value }); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    const errs = draftErrors(edit);
    if (edit.status === "duplicate" && !edit.duplicateOf.trim()) errs.duplicateOf = "Enter the number of the item that this item duplicates.";
    if (Object.keys(errs).length > 0) {
      fe.setErrors(errs);
      return;
    }
    setBusy(true);
    const dup = Number(edit.duplicateOf.replace(/^#/, ""));
    await apiCall(() => api.PUT("/admin/tracker/items/{number}", {
      params: { path: { number: item.number } },
      body: {
        ...draftBody(edit), areas: edit.areas, status: edit.status, verified: edit.verified, partlyBuilt: edit.partlyBuilt,
        ...(edit.status === "duplicate" && Number.isInteger(dup) ? { duplicateOf: dup } : {}),
      },
    }), {
      flash,
      success: "Item saved.",
      onSuccess: (next) => {
        if (!next) return;
        // Show what the server kept: the form becomes clean, and SaveButton says "Saved ✓".
        const kept = editOf(next);
        setSaved(kept);
        setEdit(kept);
        onSaved(next);
      },
      onError: (_status, err) => {
        const field = serverField(err);
        if (field) fe.setFieldError(field, serverMessage(err) ?? "Check this field.");
        return false;
      },
    });
    setBusy(false);
  }

  return (
    <form onSubmit={submit} aria-label="Edit the item" className="mb-6 rounded-xl border bg-white p-5">
      <div className="grid gap-x-4 sm:grid-cols-2">
        <label className="mb-4 block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Status</span>
          <select className={selectClass} value={edit.status} onChange={(e) => set("status", e.target.value as TrackerStatus)}>
            {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
          <FieldError msg={fe.errors.status} />
        </label>
        {edit.status === "duplicate" && (
          <TextField label="A duplicate of item" inputMode="numeric" placeholder="12" value={edit.duplicateOf}
            onChange={(e) => set("duplicateOf", e.target.value)} error={fe.errors.duplicateOf} />
        )}
      </div>
      <ItemFields draft={edit} errors={fe.errors} municipalities={municipalities}
        onChange={(next, field) => { fe.clearField(field); setEdit({ ...edit, ...next }); }} />
      <fieldset className="mb-4">
        <legend className="mb-1 text-sm font-medium text-slate-700">Labels</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={edit.verified} onChange={(e) => set("verified", e.target.checked)} />verified</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={edit.partlyBuilt} onChange={(e) => set("partlyBuilt", e.target.checked)} />partly built</label>
        </div>
      </fieldset>
      <SaveButton dirty={dirty} busy={busy} />
    </form>
  );
}

// The links are a separate form, after the item form (a form never goes inside a form).
function Links({ item, onChanged }: { item: TrackerItem; onChanged: (it: TrackerItem) => void }) {
  const flash = useFlash();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const path = { params: { path: { number: item.number } } };

  async function add(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    if (!url.trim()) {
      setError("Enter the address of a pull request or a commit.");
      return;
    }
    setBusy(true);
    await apiCall(() => api.POST("/admin/tracker/items/{number}/links", { ...path, body: { url: url.trim() } }), {
      flash,
      success: "Link added.",
      onSuccess: (next) => {
        setUrl("");
        if (next) onChanged(next);
      },
      onError: (_status, err) => {
        if (serverField(err) === "url") {
          setError(serverMessage(err));
          return true;
        }
        return false;
      },
    });
    setBusy(false);
  }

  async function remove(linkId: string) {
    await apiCall(() => api.DELETE("/admin/tracker/items/{number}/links/{linkId}", { params: { path: { number: item.number, linkId } } }), {
      flash,
      success: "Link removed.",
      onSuccess: (next) => next && onChanged(next),
    });
  }

  return (
    <section aria-label="Links" className="mb-6 rounded-xl border bg-white p-5">
      <h2 className="mb-2 font-semibold text-slate-700">Pull requests and commits</h2>
      {item.links.length === 0 ? (
        <p className="mb-3 text-sm text-slate-500">No links yet.</p>
      ) : (
        <ul className="mb-3 divide-y text-sm">
          {item.links.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <span className="mr-2 text-xs text-slate-500">{l.kind === "pull_request" ? "Pull request" : "Commit"}</span>
                <a href={l.url} target="_blank" rel="noreferrer" className="break-all text-slate-800 underline">{l.url.replace("https://github.com/", "")}</a>
              </span>
              <Button type="button" size="sm" variant="secondary" onClick={() => void remove(l.id)}>Remove <span className="sr-only">{l.url}</span></Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} aria-label="Add a link" className="flex flex-wrap items-start gap-2">
        <div className="min-w-64 flex-1">
          <TextField label="Address on github.com" type="url" maxLength={2000} placeholder="https://github.com/arelplane/harbormaster/pull/12"
            value={url} onChange={(e) => { setError(undefined); setUrl(e.target.value); }} error={error} />
        </div>
        <Button disabled={busy} className="mt-6">{busy ? "Adding…" : "Add the link"}</Button>
      </form>
    </section>
  );
}

// The files of the item (not of a comment), and a form to attach more (#304).
function Files({ item, onChanged }: { item: TrackerItem; onChanged: (it: TrackerItem) => void }) {
  const flash = useFlash();
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const own = item.attachments.filter((f) => !f.commentId);

  async function attach(e: FormEvent) {
    e.preventDefault();
    if (files.length === 0) return;
    setBusy(true);
    const { item: next, errors } = await uploadFiles(item.number, files);
    if (next) onChanged(next);
    if (errors.length) flash.error(errors.join(" "));
    else flash.success(files.length === 1 ? "File attached." : `${files.length} files attached.`);
    setFiles([]);
    setBusy(false);
  }

  return (
    <section aria-label="Files of the item" className="mb-6 rounded-xl border bg-white p-5">
      <h2 className="mb-2 font-semibold text-slate-700">Files</h2>
      {own.length === 0 ? <p className="mb-3 text-sm text-slate-500">No files yet.</p> : (
        <div className="mb-3"><AttachmentList number={item.number} files={own} onChanged={onChanged} /></div>
      )}
      <form onSubmit={attach} aria-label="Attach files">
        <FilePicker files={files} onChange={setFiles} />
        {files.length > 0 && <Button disabled={busy}>{busy ? "Attaching…" : files.length === 1 ? "Attach the file" : `Attach ${files.length} files`}</Button>}
      </form>
    </section>
  );
}
