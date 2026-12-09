import { useEffect, useRef, useState } from "react";
import type { components } from "@harbor/core";
import { apiPath, apiUrl } from "../lib/appBase";
import { serverMessage } from "../lib/apiCall";
import { api, csrfToken_ } from "../auth/csrf";
import { fieldBorder, FieldError } from "../lib/formErrors";

type DocumentCheckResult = components["schemas"]["DocumentCheckResult"];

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
  webp: "image/webp",
  heic: "image/heic",
  image: "image/*",
};

// Default accept lets mobile OS offer both the built-in camera/document scanner and the file/photo picker.
const DEFAULT_DOCUMENT_ACCEPT = "image/*,application/pdf";

export const DOCUMENT_UPLOAD_CONCURRENCY = 2;

type Uploaded = { id: string; name: string };
type UploadBatch = { remaining: number; succeeded: number; expiry: string; customerUserId?: string };
type QueuedUpload = { file: File; batch: UploadBatch };
type CheckState = { checking?: boolean; result?: DocumentCheckResult };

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
  fieldLabel,
  instructions,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  config?: DocumentConfig;
  error?: string;
  idPrefix: string;
  customerUserId?: string;
  onBusyChange?: (busy: boolean) => void;
  fieldLabel?: string;
  instructions?: string;
}) {
  const multiple = !!config?.multiple;
  const propIds = toIds(value);

  // Sync a ref with incoming value changes so concurrent or out-of-order uploads never
  // overwrite each other before the parent re-renders.
  const prevPropIdsRef = useRef<string[]>(propIds);
  const idsRef = useRef<string[]>(propIds);
  if (!sameIdList(prevPropIdsRef.current, propIds)) {
    prevPropIdsRef.current = propIds;
    idsRef.current = propIds;
  }

  // Remember just-uploaded filenames for display (pre-existing ids show a generic label).
  const [names, setNames] = useState<Record<string, string>>({});
  const [checks, setChecks] = useState<Record<string, CheckState>>({});
  const [expiry, setExpiry] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [removeError, setRemoveError] = useState("");

  const mountedRef = useRef(true);
  const queueRef = useRef<QueuedUpload[]>([]);
  const activeCountRef = useRef(0);
  const busyRef = useRef(false);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const multipleRef = useRef(multiple);
  multipleRef.current = multiple;
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;
  const customerUserIdRef = useRef(customerUserId);
  customerUserIdRef.current = customerUserId;
  const fieldLabelRef = useRef(fieldLabel);
  fieldLabelRef.current = fieldLabel;
  const instructionsRef = useRef(instructions ?? config?.instructions);
  instructionsRef.current = instructions ?? config?.instructions;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueRef.current = [];
    };
  }, []);

  const configuredAccept = (config?.acceptedTypes ?? [])
    .map((t) => ACCEPT_HINT[t.toLowerCase()] ?? "")
    .filter(Boolean)
    .join(",");
  const accept = configuredAccept || DEFAULT_DOCUMENT_ACCEPT;
  const acceptsImages = accept.includes("image/");
  const pickerHint = acceptsImages
    ? multiple
      ? "Take photos with your camera or choose files."
      : "Take a photo with your camera or choose a file."
    : multiple
      ? "Choose PDF files from your device."
      : "Choose a PDF file from your device.";

  const emit = (next: string[]) => {
    idsRef.current = next;
    onChangeRef.current(multipleRef.current ? next : (next[0] ?? ""));
  };

  function setBusyState(next: boolean) {
    if (!mountedRef.current || busyRef.current === next) return;
    busyRef.current = next;
    setBusy(next);
    onBusyChangeRef.current?.(next);
  }

  function addError(message: string) {
    if (!mountedRef.current) return;
    setErrors((prev) => [...prev, message]);
  }

  function clearCheck(docId: string) {
    setChecks((prev) => {
      if (!(docId in prev)) return prev;
      const next = { ...prev };
      delete next[docId];
      return next;
    });
  }

  async function runCheck(docId: string) {
    setChecks((prev) => ({ ...prev, [docId]: { checking: true } }));
    const label = fieldLabelRef.current?.trim() || "Document";
    const note = instructionsRef.current?.trim() || null;
    try {
      const res = await api.POST("/documents/{id}/check", {
        params: { path: { id: docId } },
        body: { fieldLabel: label, instructions: note },
      });
      if (!mountedRef.current || !idsRef.current.includes(docId)) return;
      if (res.response.ok && res.data && res.data.status === "warning") {
        setChecks((prev) => ({ ...prev, [docId]: { checking: false, result: res.data } }));
        return;
      }
      clearCheck(docId);
    } catch {
      if (!mountedRef.current) return;
      clearCheck(docId);
    }
  }

  async function runUpload(item: QueuedUpload) {
    const fileName = item.file.name || "Document";
    try {
      const fd = new FormData();
      if (item.batch.expiry) fd.append("expiryDate", item.batch.expiry);
      fd.append("file", item.file);
      const token = await csrfToken_();
      if (!mountedRef.current) return;
      const targetPath = item.batch.customerUserId
        ? `/admin/users/${item.batch.customerUserId}/documents`
        : "/documents";
      const res = await fetch(apiUrl(targetPath), {
        method: "POST",
        body: fd,
        credentials: "include",
        headers: { "X-CSRF-Token": token },
      });
      if (!mountedRef.current) return;
      if (res.status === 413) {
        addError(`${fileName}: This file is larger than 25 MB.`);
        return;
      }
      if (res.status === 415) {
        addError(`${fileName}: This file type is not accepted.`);
        return;
      }
      if (!res.ok) {
        let msg: string | undefined;
        try {
          msg = serverMessage(await res.json());
        } catch {
          // Plain-text or empty error body uses the default message.
        }
        if (!mountedRef.current) return;
        addError(`${fileName}: ${msg ?? "The upload failed. Try again."}`);
        return;
      }
      const doc = (await res.json()) as Uploaded & { originalFilename?: string };
      if (!mountedRef.current) return;
      item.batch.succeeded += 1;
      setNames((m) => ({ ...m, [doc.id]: doc.originalFilename || fileName }));
      const next = multipleRef.current
        ? (idsRef.current.includes(doc.id) ? idsRef.current : [...idsRef.current, doc.id])
        : [doc.id];
      emit(next);
      void runCheck(doc.id);
    } catch {
      if (!mountedRef.current) return;
      addError(`${fileName}: The document could not be uploaded. Try again.`);
    } finally {
      activeCountRef.current = Math.max(0, activeCountRef.current - 1);
      if (mountedRef.current) {
        item.batch.remaining -= 1;
        if (item.batch.remaining === 0 && item.batch.succeeded > 0 && item.batch.expiry) {
          const batchExpiry = item.batch.expiry;
          setExpiry((cur) => (cur === batchExpiry ? "" : cur));
        }
        pumpQueue();
        if (activeCountRef.current === 0 && queueRef.current.length === 0) {
          setBusyState(false);
        }
      }
    }
  }

  function pumpQueue() {
    while (
      mountedRef.current &&
      activeCountRef.current < DOCUMENT_UPLOAD_CONCURRENCY &&
      queueRef.current.length > 0
    ) {
      const next = queueRef.current.shift();
      if (!next) break;
      activeCountRef.current += 1;
      void runUpload(next);
    }
  }

  function enqueueFiles(selected: File[]) {
    if (!multipleRef.current && (busyRef.current || activeCountRef.current > 0 || queueRef.current.length > 0)) {
      return;
    }
    const files = multipleRef.current ? selected : selected.slice(0, 1);
    if (files.length === 0) return;
    setErrors([]);
    setRemoveError("");
    const batch: UploadBatch = {
      remaining: files.length,
      succeeded: 0,
      expiry: config?.expires ? expiry : "",
      customerUserId: customerUserIdRef.current,
    };
    for (const file of files) {
      queueRef.current.push({ file, batch });
    }
    setBusyState(true);
    pumpQueue();
  }

  async function remove(id: string) {
    setRemoveError("");
    if (customerUserIdRef.current) {
      // Remove this form's reference. The customer keeps their uploaded document.
      clearCheck(id);
      emit(idsRef.current.filter((x) => x !== id));
      return;
    }
    try {
      const token = await csrfToken_();
      if (!mountedRef.current) return;
      const res = await fetch(apiUrl(`/documents/${id}`), {
        method: "DELETE",
        credentials: "include",
        headers: { "X-CSRF-Token": token },
      });
      if (!mountedRef.current) return;
      if (res.status === 409) {
        setRemoveError("This document is part of an approved permit and cannot be removed.");
        return;
      }
      if (!res.ok && res.status !== 404) {
        setRemoveError("The document could not be removed. Try again.");
        return;
      }
      // 204 (removed) or 404 (already gone) -> drop the reference either way.
      clearCheck(id);
      emit(idsRef.current.filter((x) => x !== id));
    } catch {
      if (!mountedRef.current) return;
      setRemoveError("The document could not be removed. Try again.");
    }
  }

  return (
    <div className="min-w-0">
      {propIds.length > 0 && (
        <ul className="mb-2 space-y-1.5">
          {propIds.map((id) => {
            const check = checks[id];
            const displayName = names[id] ?? (customerUserId ? "Document uploaded" : "View document");
            const warning = check?.result?.status === "warning" ? check.result : null;
            return (
              <li key={id} className="space-y-1.5">
                <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border bg-slate-50 px-3 py-1.5 text-sm">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    {customerUserId ? (
                      <span className="min-w-0 truncate text-slate-700">{displayName}</span>
                    ) : (
                      <a
                        href={apiPath(`/documents/${id}`)}
                        target="_blank"
                        rel="noreferrer"
                        className="min-w-0 truncate text-slate-700 underline hover:text-slate-900"
                      >
                        {displayName}
                      </a>
                    )}
                    {check?.checking && <span className="shrink-0 text-xs text-slate-500">Checking…</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => void remove(id)}
                    className="ml-2 shrink-0 text-slate-400 hover:text-red-600"
                    aria-label="Remove document"
                  >
                    ✕
                  </button>
                </div>
                {warning && (
                  <div
                    role="status"
                    aria-label={`Document check warning for ${displayName}`}
                    className="flex min-w-0 items-start justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                  >
                    <div className="min-w-0 flex-1 space-y-1 break-words">
                      <p className="font-medium">Check this upload ({displayName})</p>
                      {warning.warnings.map((w, idx) => (
                        <p key={idx}>{w}</p>
                      ))}
                      {warning.suggestions.length > 0 && (
                        <ul className="list-disc space-y-0.5 pl-4 text-amber-800">
                          {warning.suggestions.map((s, idx) => (
                            <li key={idx}>{s}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => clearCheck(id)}
                      className="shrink-0 text-amber-700 hover:text-amber-950"
                      aria-label={`Dismiss warning for ${displayName}`}
                    >
                      ×
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {(multiple || propIds.length === 0) && (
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
            multiple={multiple}
            accept={accept}
            disabled={busy}
            className={`block w-full min-w-0 text-sm ${fieldBorder(error)}`}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              enqueueFiles(files);
            }}
          />
          <p className="text-xs text-slate-500">{pickerHint}</p>
        </div>
      )}
      {busy && <p className="mt-1 text-xs text-slate-500">Uploading…</p>}
      {(errors.length > 0 || removeError) && (
        <div role="alert" className="mt-1 space-y-0.5 text-xs text-red-600">
          {errors.map((m, i) => (
            <p key={i}>{m}</p>
          ))}
          {removeError && <p>{removeError}</p>}
        </div>
      )}
      <FieldError msg={error} />
    </div>
  );
}

function toIds(v: unknown): string[] {
  if (typeof v === "string") return v ? [v] : [];
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string" && !!x);
  return [];
}

function sameIdList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
