import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/Button";
import { CERTIFICATE_ACCEPT, readCertificate, type InsuranceExtraction } from "./certificate";

export const CERTIFICATE_UPLOAD_CONCURRENCY = 2;

export type CertificateAttachment = {
  key: string;
  name: string;
  documentId?: string;
  url?: string;
  stored?: boolean;
  status: "queued" | "reading" | "ready" | "error";
  error?: string;
  notes?: string[];
};

type QueuedFile = { key: string; file: File };

/**
 * CertificatePicker is the "Fill from your insurance certificate" block at the top of the
 * policy form. It accepts one or more files, reads them through a bounded upload queue, and
 * hands each extraction draft to the form. Nothing is saved here.
 */
export function CertificatePicker({
  initialAttached,
  onBatchComplete,
  onExtracted,
  onCertificatesChange,
}: {
  /** The certificate on the policy right now, when there is one. */
  initialAttached?: { id: string; name: string; url?: string } | null;
  onExtracted: (file: File, draft: InsuranceExtraction) => void;
  onCertificatesChange: (state: { documentId: string | null; notes: string[]; remainingKeys: string[]; busy: boolean }) => void;
  onBatchComplete?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<CertificateAttachment[]>(() =>
    initialAttached
      ? [{
          key: `stored-${initialAttached.id}`,
          name: initialAttached.name,
          documentId: initialAttached.id,
          url: initialAttached.url,
          stored: true,
          status: "ready",
        }]
      : [],
  );
  const itemsRef = useRef<CertificateAttachment[]>(items);
  itemsRef.current = items;

  const mountedRef = useRef(true);
  const queueRef = useRef<QueuedFile[]>([]);
  const activeCountRef = useRef(0);
  const batchSucceededRef = useRef(0);
  const seqRef = useRef(1);

  const onExtractedRef = useRef(onExtracted);
  onExtractedRef.current = onExtracted;
  const onCertificatesChangeRef = useRef(onCertificatesChange);
  onCertificatesChangeRef.current = onCertificatesChange;
  const onBatchCompleteRef = useRef(onBatchComplete);
  onBatchCompleteRef.current = onBatchComplete;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueRef.current = [];
    };
  }, []);

  function commitItems(next: CertificateAttachment[]) {
    itemsRef.current = next;
    setItems(next);
    const newlyReadyDocs = next.filter((it) => !it.stored && it.status === "ready" && it.documentId);
    const readyDocs =
      newlyReadyDocs.length > 0
        ? newlyReadyDocs
        : next.filter((it) => it.status === "ready" && it.documentId);
    const primaryId = readyDocs[0]?.documentId ?? null;
    const notes = Array.from(new Set(readyDocs.flatMap((it) => it.notes ?? [])));
    const busy = next.some((it) => it.status === "queued" || it.status === "reading");
    onCertificatesChangeRef.current({
      documentId: primaryId,
      notes,
      remainingKeys: readyDocs.map((it) => it.key),
      busy,
    });
  }

  async function processOne(entry: QueuedFile) {
    if (!mountedRef.current) return;
    commitItems(
      itemsRef.current.map((it) =>
        it.key === entry.key ? { ...it, status: "reading", error: undefined } : it,
      ),
    );
    try {
      const r = await readCertificate(entry.file);
      if (!mountedRef.current) return;
      // Ignore completion if the user removed this row while it was uploading.
      if (!itemsRef.current.some((it) => it.key === entry.key)) return;
      if (!r.ok) {
        commitItems(
          itemsRef.current.map((it) =>
            it.key === entry.key ? { ...it, status: "error", error: r.message } : it,
          ),
        );
        return;
      }
      // Drop any stored placeholder once a replacement certificate reads successfully.
      commitItems(
        itemsRef.current
          .filter((it) => !it.stored || it.key === entry.key)
          .map((it) =>
            it.key === entry.key
              ? {
                  ...it,
                  status: "ready",
                  documentId: r.result.documentId,
                  notes: r.result.notes,
                  error: undefined,
                }
              : it,
          ),
      );
      onExtractedRef.current(entry.file, r.result);
      batchSucceededRef.current += 1;
    } catch {
      if (!mountedRef.current) return;
      if (!itemsRef.current.some((it) => it.key === entry.key)) return;
      commitItems(
        itemsRef.current.map((it) =>
          it.key === entry.key
            ? { ...it, status: "error", error: "Could not read certificate. Please try again." }
            : it,
        ),
      );
    } finally {
      activeCountRef.current = Math.max(0, activeCountRef.current - 1);
      if (mountedRef.current) {
        pumpQueue();
        if (activeCountRef.current === 0 && queueRef.current.length === 0) {
          const succeeded = batchSucceededRef.current;
          batchSucceededRef.current = 0;
          if (succeeded > 0) onBatchCompleteRef.current?.();
        }
      }
    }
  }

  function pumpQueue() {
    while (
      mountedRef.current &&
      activeCountRef.current < CERTIFICATE_UPLOAD_CONCURRENCY &&
      queueRef.current.length > 0
    ) {
      const next = queueRef.current.shift();
      if (!next) break;
      if (!itemsRef.current.some((it) => it.key === next.key)) continue;
      activeCountRef.current += 1;
      void processOne(next);
    }
  }

  function enqueueFiles(files: File[]) {
    if (files.length === 0) return;
    // Keep the stored certificate intact until a newly uploaded replacement succeeds,
    // while clearing any prior failed rows when picking new files.
    const kept = itemsRef.current.filter((it) => it.status !== "error");
    const added: CertificateAttachment[] = [];
    for (const file of files) {
      const key = `cert-${seqRef.current++}`;
      added.push({ key, name: file.name || "Certificate", status: "queued" });
      queueRef.current.push({ key, file });
    }
    commitItems([...kept, ...added]);
    pumpQueue();
  }

  function removeItem(key: string) {
    queueRef.current = queueRef.current.filter((q) => q.key !== key);
    commitItems(itemsRef.current.filter((it) => it.key !== key));
  }

  const busy = items.some((it) => it.status === "queued" || it.status === "reading");
  const hasStored = items.some((it) => it.stored);
  const hasReady = items.some((it) => !it.stored && it.status === "ready");
  const buttonLabel = busy
    ? "Reading…"
    : hasStored
      ? "Replace certificate"
      : hasReady
        ? "Add another certificate"
        : "Fill from your insurance certificate";

  const hasActiveOrReadyReplacement = items.some(
    (it) => !it.stored && (it.status === "queued" || it.status === "reading" || it.status === "ready"),
  );
  const visibleItems = items.filter((it) => it.status !== "error" && (!it.stored || !hasActiveOrReadyReplacement));
  const errorItems = items.filter((it) => it.status === "error" && it.error);

  return (
    <div className="rounded-lg border border-dashed border-slate-300 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          multiple
          accept={CERTIFICATE_ACCEPT}
          className="sr-only"
          aria-label="Choose your insurance certificate"
          onChange={(e) => {
            const chosen = Array.from(e.target.files ?? []);
            e.target.value = "";
            enqueueFiles(chosen);
          }}
        />
        <Button type="button" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
          {buttonLabel}
        </Button>
        <span className="text-xs text-slate-500">
          Choose one or more PDFs or photos of your certificate. We read them and fill the form. Check the form, then save.
        </span>
      </div>
      {visibleItems.length > 0 && (
        <ul aria-label="Certificates" className="mt-2 space-y-1">
          {visibleItems.map((item) => (
            <li key={item.key} className="flex items-center gap-2 text-sm text-slate-700">
              <span>Certificate:</span>
              {item.url ? (
                <a className="underline" href={item.url} target="_blank" rel="noreferrer">
                  {item.name}
                </a>
              ) : (
                <span>{item.name}</span>
              )}
              {item.status === "queued" && <span className="text-xs text-slate-500">Queued</span>}
              {item.status === "reading" && <span className="text-xs text-slate-500">Reading…</span>}
              <button
                type="button"
                className="text-slate-500 hover:text-slate-800"
                aria-label={
                  visibleItems.length === 1
                    ? "Remove the certificate from this policy"
                    : `Remove the certificate from this policy: ${item.name}`
                }
                onClick={() => removeItem(item.key)}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      {errorItems.map((item) => (
        <div key={item.key} role="alert" className="mt-2 flex items-center gap-2 text-sm text-red-600">
          <span>{errorItems.length > 1 ? `${item.name}: ${item.error}` : item.error}</span>
          <button
            type="button"
            className="text-xs text-slate-500 hover:text-slate-800"
            aria-label={`Dismiss error for ${item.name}`}
            onClick={() => removeItem(item.key)}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
