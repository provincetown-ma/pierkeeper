import { useCallback, useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api, csrfToken_ } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { serverMessage } from "../lib/apiCall";
import { apiUrl } from "../lib/appBase";
import { fileSize, formatDay, formatMoment } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { Tabs } from "../ui/Tabs";

type DocumentEvidenceItem = components["schemas"]["DocumentEvidenceItem"];

function sourceSummary(doc: DocumentEvidenceItem): string {
  const labels = (doc.sources ?? []).map((s) => s.label).filter(Boolean);
  return labels.join(" · ");
}

function insuranceSummary(doc: DocumentEvidenceItem): string | null {
  const pol = doc.insurancePolicy;
  if (!pol) return null;
  const parts = [pol.provider || pol.insuredName, pol.policyNumber].filter(Boolean);
  return parts.join(" · ") || null;
}

export default function MyDocuments() {
  usePageTitle("My documents");
  const brand = useBrand();
  const flash = useFlash();

  const [view, setView] = useState<"active" | "archived">("active");
  const [docs, setDocs] = useState<DocumentEvidenceItem[] | null>(null);
  const [archived, setArchived] = useState<DocumentEvidenceItem[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    const { data, response } = await api.GET("/documents/mine");
    if (!response.ok || !data) {
      setLoadError(true);
      setDocs([]);
      return;
    }
    setDocs(data);
  }, []);

  const loadArchived = useCallback(async () => {
    const { data, response } = await api.GET("/documents/mine", {
      params: { query: { archived: true } },
    });
    if (!response.ok || !data) {
      flash.error("Couldn't load archived documents.");
      setArchived([]);
      return;
    }
    setArchived(data);
  }, [flash]);

  useEffect(() => {
    void load();
  }, [load]);

  async function removeDoc(doc: DocumentEvidenceItem) {
    setBusyId(doc.id);
    try {
      const token = await csrfToken_();
      const res = await fetch(apiUrl(`/documents/${doc.id}`), {
        method: "DELETE",
        credentials: "include",
        headers: { "X-CSRF-Token": token },
      });
      if (res.status === 409) {
        flash.error("This document is part of an approved permit and cannot be removed.");
        setConfirmRemove(null);
        return;
      }
      if (!res.ok && res.status !== 404) {
        let msg: string | undefined;
        try {
          msg = serverMessage(await res.json());
        } catch {
          // Non-JSON error body uses fallback message.
        }
        flash.error(msg ?? "Couldn't remove that document. Try again.");
        return;
      }
      flash.success(`${doc.filename} moved to archive.`);
      setConfirmRemove(null);
      await load();
      if (archived !== null) await loadArchived();
    } catch {
      flash.error("Couldn't remove that document. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function restoreDoc(doc: DocumentEvidenceItem) {
    setBusyId(doc.id);
    try {
      const { data, error, response } = await api.POST("/documents/{id}/restore", {
        params: { path: { id: doc.id } },
      });
      if (response.ok && data) {
        flash.success(`${data.originalFilename || doc.filename} restored.`);
        await Promise.all([load(), loadArchived()]);
        return;
      }
      flash.error(serverMessage(error) ?? "Couldn't restore that document.");
    } catch {
      flash.error("Couldn't restore that document.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <PageShell
      title="My documents"
      subtitle="View your uploaded documents, remove unused files, or restore archived documents."
      backLink={{ to: "/account", label: "Back to my account" }}
    >
      <div className="mb-4">
        <Tabs
          label="Document view"
          brand={brand}
          value={view}
          onChange={(k) => {
            setView(k);
            setConfirmRemove(null);
            if (k === "archived") void loadArchived();
          }}
          tabs={[
            { key: "active", label: "Active" },
            { key: "archived", label: "Archived" },
          ]}
        />
      </div>

      {view === "archived" ? (
        archived === null ? (
          <p className="text-sm text-tideline-muted">Loading…</p>
        ) : archived.length === 0 ? (
          <p className="rounded-xl border border-tideline-line bg-tideline-paper p-4 text-sm text-tideline-slate">
            No archived documents.
          </p>
        ) : (
          <ul
            aria-label="Archived documents"
            className="divide-y divide-tideline-line rounded-xl border border-tideline-line bg-tideline-paper"
          >
            {archived.map((doc) => {
              const sources = sourceSummary(doc);
              const insurance = insuranceSummary(doc);
              return (
                <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0 space-y-0.5">
                    <div className="truncate font-medium text-tideline-abyss">{doc.filename}</div>
                    <div className="tideline-tabular text-sm text-tideline-slate">
                      {fileSize(doc.sizeBytes)} · {doc.contentType}
                      {doc.expiryDate ? ` · Expires ${formatDay(doc.expiryDate)}` : ""}
                    </div>
                    {(sources || insurance) && (
                      <div className="text-xs text-tideline-slate">
                        {[sources, insurance].filter(Boolean).join(" · ")}
                      </div>
                    )}
                    <div className="tideline-tabular text-xs text-tideline-muted">
                      Removed {formatMoment(doc.removedAt)}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busyId === doc.id}
                    aria-label={`Restore ${doc.filename}`}
                    onClick={() => void restoreDoc(doc)}
                  >
                    {busyId === doc.id ? "Restoring…" : "Restore"}
                  </Button>
                </li>
              );
            })}
          </ul>
        )
      ) : docs === null ? (
        <p className="text-sm text-tideline-muted">Loading…</p>
      ) : loadError ? (
        <p className="text-sm text-tideline-muted">
          Couldn't load your documents. Please try again.
        </p>
      ) : docs.length === 0 ? (
        <p className="rounded-xl border border-tideline-line bg-tideline-paper p-4 text-sm text-tideline-slate">
          No documents yet.
        </p>
      ) : (
        <ul
          aria-label="Documents"
          className="divide-y divide-tideline-line rounded-xl border border-tideline-line bg-tideline-paper"
        >
          {docs.map((doc) => {
            const sources = sourceSummary(doc);
            const insurance = insuranceSummary(doc);
            const confirming = confirmRemove === doc.id;
            const busy = busyId === doc.id;
            return (
              <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={doc.downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="truncate font-medium text-tideline-abyss underline hover:text-tideline-magenta"
                    >
                      {doc.filename}
                    </a>
                    {doc.finalizedAt && (
                      <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">
                        Approved permit
                      </span>
                    )}
                  </div>
                  <div className="tideline-tabular text-sm text-tideline-slate">
                    {fileSize(doc.sizeBytes)} · {doc.contentType}
                    {doc.expiryDate ? ` · Expires ${formatDay(doc.expiryDate)}` : ""}
                  </div>
                  {(sources || insurance) && (
                    <div className="text-xs text-tideline-slate">
                      {[sources, insurance].filter(Boolean).join(" · ")}
                    </div>
                  )}
                  <div className="tideline-tabular text-xs text-tideline-muted">
                    Uploaded {formatMoment(doc.createdAt)}
                  </div>
                </div>
                {!doc.finalizedAt && (
                  <div className="flex shrink-0 items-center gap-2">
                    {confirming ? (
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="border-red-200 text-red-600 hover:bg-red-50"
                          disabled={busy}
                          aria-label={`Confirm remove ${doc.filename}`}
                          onClick={() => void removeDoc(doc)}
                        >
                          {busy ? "Removing…" : "Confirm remove"}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={busy}
                          onClick={() => setConfirmRemove(null)}
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        aria-label={`Remove ${doc.filename}`}
                        onClick={() => setConfirmRemove(doc.id)}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </PageShell>
  );
}
