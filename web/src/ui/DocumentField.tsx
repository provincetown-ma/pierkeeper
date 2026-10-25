import { useState } from "react";
import { csrfToken_ } from "../auth/csrf";
import { fieldBorder, FieldError } from "../lib/formErrors";

// DocumentConfig is a document field's HM-set options (stored in the field's `config`).
export type DocumentConfig = {
  acceptedTypes?: string[]; // e.g. ["pdf","jpg","png"]; empty = any allowed
  expires?: boolean; // collect an expiry date
  multiple?: boolean; // allow more than one file
  instructions?: string;
};

// Map the HM's friendly accepted-type tokens to file-input accept hints.
const ACCEPT_HINT: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  image: "image/*",
};

type Uploaded = { id: string; name: string };

// DocumentField renders a document-upload control: a file picker (+ optional expiry date),
// uploaded files shown with a download link and a remove ✕ (until finalized). The field VALUE is
// a document-id reference (a single id, or an array when `multiple`). Used inside DynamicField.
export function DocumentField({
  value,
  onChange,
  config,
  error,
  idPrefix,
  customerUserId,
  onBusyChange,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  config?: DocumentConfig;
  error?: string;
  idPrefix: string;
  customerUserId?: string;
  onBusyChange?: (busy: boolean) => void;
}) {
  const multiple = !!config?.multiple;
  const ids = toIds(value);
  // Remember just-uploaded filenames for display (pre-existing ids show a generic label).
  const [names, setNames] = useState<Record<string, string>>({});
  const [expiry, setExpiry] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const accept = (config?.acceptedTypes ?? [])
    .map((t) => ACCEPT_HINT[t.toLowerCase()] ?? "")
    .filter(Boolean)
    .join(",");

  const emit = (next: string[]) => onChange(multiple ? next : (next[0] ?? ""));

  async function upload(file: File) {
    setBusy(true);
    onBusyChange?.(true);
    setMsg("");
    try {
      const fd = new FormData();
      if (config?.expires && expiry) fd.append("expiryDate", expiry);
      fd.append("file", file);
      const res = await fetch(`${window.location.origin}/api/v1/${customerUserId ? `admin/users/${customerUserId}/documents` : "documents"}`, {
        method: "POST",
        body: fd,
        credentials: "include",
        headers: { "X-CSRF-Token": await csrfToken_() },
      });
      if (res.status === 413) {
        setMsg("That file is too large (max 25 MB).");
        return;
      }
      if (res.status === 415) {
        setMsg("That file type isn't accepted.");
        return;
      }
      if (!res.ok) {
        setMsg("Upload failed — please try again.");
        return;
      }
      const doc = (await res.json()) as Uploaded & { originalFilename: string };
      setNames((m) => ({ ...m, [doc.id]: doc.originalFilename }));
      emit(multiple ? [...ids, doc.id] : [doc.id]);
      setExpiry("");
    } catch {
      setMsg("The document could not be uploaded. Please try again.");
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  async function remove(id: string) {
    if (customerUserId) {
      // Remove this form's reference. The customer keeps their uploaded document.
      emit(ids.filter((x) => x !== id));
      return;
    }
    const res = await fetch(`${window.location.origin}/api/v1/documents/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "X-CSRF-Token": await csrfToken_() },
    });
    if (res.status === 409) {
      setMsg("That document is part of an approved permit and can't be removed.");
      return;
    }
    // 204 (removed) or 404 (already gone) → drop the reference either way.
    emit(ids.filter((x) => x !== id));
  }

  return (
    <div>
      {ids.length > 0 && (
        <ul className="mb-2 space-y-1">
          {ids.map((id) => (
            <li key={id} className="flex items-center justify-between rounded-lg border bg-slate-50 px-3 py-1.5 text-sm">
              {customerUserId ? <span className="truncate text-slate-700">{names[id] ?? "Document uploaded"}</span> : <a
                href={`/api/v1/documents/${id}`}
                target="_blank"
                rel="noreferrer"
                className="truncate text-slate-700 underline hover:text-slate-900"
              >
                {names[id] ?? "View document"}
              </a>}
              <button
                type="button"
                onClick={() => void remove(id)}
                className="ml-3 shrink-0 text-slate-400 hover:text-red-600"
                aria-label="Remove document"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      {(multiple || ids.length === 0) && (
        <div className="space-y-2">
          {config?.expires && (
            <input
              type="date"
              aria-label="Document expiry date"
              className="rounded-lg border px-3 py-2 text-sm"
              value={expiry}
              onChange={(e) => setExpiry(e.target.value)}
            />
          )}
          <input
            id={idPrefix}
            type="file"
            accept={accept || undefined}
            disabled={busy}
            className={`block w-full text-sm ${fieldBorder(error)}`}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = "";
            }}
          />
        </div>
      )}
      {busy && <p className="mt-1 text-xs text-slate-400">Uploading…</p>}
      {msg && <p className="mt-1 text-xs text-red-600">{msg}</p>}
      <FieldError msg={error} />
    </div>
  );
}

function toIds(v: unknown): string[] {
  if (typeof v === "string") return v ? [v] : [];
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string" && !!x);
  return [];
}
