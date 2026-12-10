import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { apiPath } from "../lib/appBase";
import { fileSize, formatDay, money } from "../lib/format";
import { isPast } from "../people/display";
import { DetailsCard } from "./DetailsLayout";
import { StateGlyph, type TidelineState } from "./StateGlyph";

export type DocumentEvidenceItem = components["schemas"]["DocumentEvidenceItem"];
export type DocumentEvidenceSource = components["schemas"]["DocumentEvidenceSource"];
export type DocumentEvidenceInsurance = components["schemas"]["DocumentEvidenceInsurance"];

export interface VesselDocumentScope {
  vesselId: string;
  insurancePolicyId?: string | null;
  recordIds?: readonly string[];
}

export type DocumentsBoxSource =
  | { kind: "mine"; vesselScope?: VesselDocumentScope }
  | { kind: "admin-user"; userId: string }
  | { kind: "admin-vessel"; vesselId: string };

export interface DocumentsBoxProps {
  source: DocumentsBoxSource;
  mode?: "personal" | "admin";
  title?: string;
  action?: ReactNode;
  /** Optional content placed above the documents list inside the same DetailsCard (e.g. VesselInsurance). */
  before?: ReactNode;
  className?: string;
}

function sourceKey(s: DocumentEvidenceSource): string {
  return `${s.kind}:${s.recordId ?? ""}:${s.label}`;
}

/**
 * Deduplicate DocumentEvidenceItem entries by document id while merging every authorized source label.
 */
export function deduplicateDocumentEvidence(
  items: readonly DocumentEvidenceItem[],
): DocumentEvidenceItem[] {
  const byId = new Map<string, DocumentEvidenceItem>();

  for (const item of items) {
    if (!item?.id || !item.filename) continue;
    const existing = byId.get(item.id);
    if (!existing) {
      const seenSources = new Set<string>();
      const uniqueSources: DocumentEvidenceSource[] = [];
      for (const src of item.sources ?? []) {
        if (!src?.label) continue;
        const k = sourceKey(src);
        if (seenSources.has(k)) continue;
        seenSources.add(k);
        uniqueSources.push(src);
      }
      byId.set(item.id, {
        ...item,
        sources: uniqueSources,
      });
      continue;
    }

    const seenSources = new Set(existing.sources.map(sourceKey));
    const mergedSources = [...existing.sources];
    for (const src of item.sources ?? []) {
      if (!src?.label) continue;
      const k = sourceKey(src);
      if (seenSources.has(k)) continue;
      seenSources.add(k);
      mergedSources.push(src);
    }

    byId.set(item.id, {
      ...existing,
      expiryDate: existing.expiryDate ?? item.expiryDate,
      finalizedAt: existing.finalizedAt ?? item.finalizedAt,
      removedAt: existing.removedAt ?? item.removedAt,
      insurancePolicy: existing.insurancePolicy ?? item.insurancePolicy,
      sources: mergedSources,
    });
  }

  return [...byId.values()];
}

/**
 * Narrow /documents/mine items on a Customer vessel page to documents referenced by that vessel,
 * its linked insurance policy, or its permits and applications, while keeping all source labels.
 */
export function filterDocumentsForVessel(
  items: readonly DocumentEvidenceItem[],
  scope: VesselDocumentScope,
): DocumentEvidenceItem[] {
  const recordSet = new Set((scope.recordIds ?? []).filter(Boolean));
  return items.filter((item) => {
    if (
      scope.insurancePolicyId &&
      item.insurancePolicy?.id &&
      item.insurancePolicy.id === scope.insurancePolicyId
    ) {
      return true;
    }
    return (item.sources ?? []).some((src) => {
      if (src.kind === "vessel" && src.recordId === scope.vesselId) return true;
      if (
        src.kind === "insurance" &&
        scope.insurancePolicyId &&
        src.recordId === scope.insurancePolicyId
      ) {
        return true;
      }
      if (
        (src.kind === "application" || src.kind === "permit") &&
        src.recordId &&
        recordSet.has(src.recordId)
      ) {
        return true;
      }
      return false;
    });
  });
}

/**
 * Build the tenant-scoped download URL for the active viewer area using apiPath.
 * Customer views open `/documents/{id}`; Admin views open `/admin/documents/{id}`.
 */
export function documentDownloadHref(
  viewerMode: "personal" | "admin",
  item: Pick<DocumentEvidenceItem, "id">,
): string {
  return apiPath(
    viewerMode === "admin"
      ? `/admin/documents/${item.id}`
      : `/documents/${item.id}`,
  );
}

function formatDaySafe(raw?: string | null): string {
  if (!raw) return "";
  const day = raw.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  return formatDay(day);
}

export function documentDisplayState(item: DocumentEvidenceItem): {
  state: TidelineState;
  label: string;
  expired: boolean;
} {
  const policyExpiry = item.insurancePolicy?.expiryDate ?? null;
  const effectiveExpiry = policyExpiry ?? item.expiryDate ?? null;

  if (effectiveExpiry && isPast(effectiveExpiry)) {
    return { state: "lapses_soon", label: "Expired", expired: true };
  }
  if (item.finalizedAt) {
    return { state: "held", label: "Finalized", expired: false };
  }
  if (effectiveExpiry) {
    return { state: "held", label: "Valid", expired: false };
  }
  return { state: "open", label: "On file", expired: false };
}

function renderSourceLabel(src: DocumentEvidenceSource) {
  if (src.kind === "permit" && src.label.startsWith("Permit ") && !src.label.startsWith("Permit: ")) {
    const identifier = src.label.slice("Permit ".length);
    return (
      <>
        <span>Permit </span>
        <span className="tideline-mono font-medium text-tideline-abyss">{identifier}</span>
      </>
    );
  }
  if (src.kind === "application" && src.label.startsWith("Application #")) {
    const identifier = src.label.slice("Application ".length);
    return (
      <>
        <span>Application </span>
        <span className="tideline-mono font-medium text-tideline-abyss">{identifier}</span>
      </>
    );
  }
  return src.label;
}

function PolicyMetadata({ policy }: { policy: DocumentEvidenceInsurance }) {
  const provider = policy.provider?.trim() ?? "";
  const policyNumber = policy.policyNumber?.trim() ?? "";
  const insuredName = policy.insuredName?.trim() ?? "";
  const hullId = policy.hullId?.trim() ?? "";
  const effective = formatDaySafe(policy.effectiveDate);
  const expiry = formatDaySafe(policy.expiryDate);
  const expired = isPast(policy.expiryDate);

  const hasAnyField =
    Boolean(provider) ||
    Boolean(policyNumber) ||
    Boolean(insuredName) ||
    Boolean(effective) ||
    Boolean(expiry) ||
    policy.liabilityLimitCents != null ||
    Boolean(hullId);

  if (!hasAnyField) return null;

  return (
    <div className="rounded-lg border border-tideline-line bg-tideline-deep/70 px-3 py-2 text-xs text-tideline-slate space-y-1">
      {(provider || policyNumber || insuredName) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {provider && (
            <span className="font-medium text-tideline-abyss">{provider}</span>
          )}
          {!provider && insuredName && (
            <span className="font-medium text-tideline-abyss">{insuredName}</span>
          )}
          {policyNumber && (
            <span className="tideline-mono font-medium text-tideline-abyss">
              {policyNumber}
            </span>
          )}
          {provider && insuredName && insuredName !== provider && (
            <span className="text-tideline-muted">{insuredName}</span>
          )}
        </div>
      )}
      {(effective || expiry || policy.liabilityLimitCents != null || hullId) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-tideline-muted">
          {effective && (
            <span className="tideline-tabular">Effective {effective}</span>
          )}
          {expiry && (
            <span
              className={`tideline-tabular ${
                expired ? "font-medium text-tideline-magenta" : ""
              }`}
            >
              {expired ? `Expired ${expiry}` : `Expires ${expiry}`}
            </span>
          )}
          {policy.liabilityLimitCents != null && (
            <span className="tideline-tabular">
              {money(policy.liabilityLimitCents)} liability
            </span>
          )}
          {hullId && (
            <span>
              Hull <span className="tideline-mono text-tideline-abyss">{hullId}</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Shared Tideline evidence box displaying authorized files, source labels, and linked policy metadata.
 */
export function DocumentsBox({
  source,
  mode,
  title = "Documents",
  action,
  before,
  className,
}: DocumentsBoxProps) {
  const viewerMode: "personal" | "admin" =
    mode ?? (source.kind === "mine" ? "personal" : "admin");

  const [items, setItems] = useState<DocumentEvidenceItem[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const loadVersion = useRef(0);

  const sourceKind = source.kind;
  const targetId =
    source.kind === "admin-user"
      ? source.userId
      : source.kind === "admin-vessel"
        ? source.vesselId
        : "";
  const vesselScope = source.kind === "mine" ? source.vesselScope : undefined;

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setStatus("loading");

    // Enforce Customer vs Admin endpoint separation at runtime as well as in types.
    if (viewerMode === "personal" && sourceKind !== "mine") {
      setItems([]);
      setStatus("error");
      return;
    }
    if (viewerMode === "admin" && sourceKind === "mine") {
      setItems([]);
      setStatus("error");
      return;
    }

    try {
      const res =
        sourceKind === "mine"
          ? await api.GET("/documents/mine")
          : sourceKind === "admin-user"
            ? await api.GET("/admin/users/{id}/documents", {
                params: { path: { id: targetId } },
              })
            : await api.GET("/admin/vessels/{id}/documents", {
                params: { path: { id: targetId } },
              });

      if (version !== loadVersion.current) return;
      if (!res.response.ok || !Array.isArray(res.data)) {
        setStatus("error");
        return;
      }

      setItems(deduplicateDocumentEvidence(res.data));
      setStatus("ready");
    } catch {
      if (version === loadVersion.current) {
        setStatus("error");
      }
    }
  }, [sourceKind, targetId, viewerMode]);

  useEffect(() => {
    void load();
    return () => {
      ++loadVersion.current;
    };
  }, [load]);

  const visibleItems = useMemo(() => {
    if (!vesselScope) return items;
    return filterDocumentsForVessel(items, vesselScope);
  }, [items, vesselScope]);

  const listContent =
    status === "loading" ? (
      <p role="status" className="text-sm text-tideline-slate">
        Loading documents…
      </p>
    ) : status === "error" ? (
      <div role="alert" className="space-y-2.5">
        <p className="text-sm text-tideline-abyss">Documents could not be loaded.</p>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3 py-1.5 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-10 motion-reduce:transition-none"
        >
          Retry
        </button>
      </div>
    ) : visibleItems.length === 0 ? (
      <p className="text-sm text-tideline-slate">No documents yet.</p>
    ) : (
      <ul aria-label="Authorized documents" className="divide-y divide-tideline-line">
        {visibleItems.map((item) => {
          const stateSpec = documentDisplayState(item);
          const uploadedDay = formatDaySafe(item.createdAt);
          const docExpiry =
            !item.insurancePolicy?.expiryDate ? formatDaySafe(item.expiryDate) : "";
          const docExpired = Boolean(docExpiry && isPast(item.expiryDate));
          const href = documentDownloadHref(viewerMode, item);

          return (
            <li
              key={item.id}
              className="min-w-0 space-y-2 py-3 first:pt-0 last:pb-0"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-11 min-w-0 max-w-full flex-1 items-center rounded-xs py-1 text-sm font-medium text-tideline-abyss underline decoration-tideline-line underline-offset-3 wrap-anywhere transition-colors hover:text-tideline-magenta-hover hover:decoration-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-0 sm:py-0 motion-reduce:transition-none"
                >
                  {item.filename}
                </a>
                <span
                  className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 ${
                    stateSpec.expired
                      ? "border-tideline-magenta/30 bg-tideline-magenta/10"
                      : "border-tideline-line bg-tideline-fog"
                  }`}
                >
                  <StateGlyph
                    state={stateSpec.state}
                    label={stateSpec.label}
                    size="sm"
                  />
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-tideline-muted">
                <span className="tideline-tabular">{fileSize(item.sizeBytes)}</span>
                {item.contentType && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="wrap-anywhere">{item.contentType}</span>
                  </>
                )}
                {uploadedDay && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tideline-tabular">Uploaded {uploadedDay}</span>
                  </>
                )}
                {docExpiry && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`tideline-tabular ${
                        docExpired ? "font-medium text-tideline-magenta" : ""
                      }`}
                    >
                      {docExpired ? `Expired ${docExpiry}` : `Expires ${docExpiry}`}
                    </span>
                  </>
                )}
              </div>

              {item.sources.length > 0 && (
                <ul
                  aria-label="Document sources"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {item.sources.map((src) => (
                    <li
                      key={sourceKey(src)}
                      className="max-w-full rounded-full border border-tideline-line bg-tideline-fog px-2.5 py-0.5 text-xs text-tideline-slate wrap-anywhere"
                    >
                      {renderSourceLabel(src)}
                    </li>
                  ))}
                </ul>
              )}

              {item.insurancePolicy && (
                <PolicyMetadata policy={item.insurancePolicy} />
              )}
            </li>
          );
        })}
      </ul>
    );

  const cardStatus =
    before !== undefined
      ? "ready"
      : status === "loading"
        ? "loading"
        : status === "error"
          ? "ready"
          : visibleItems.length === 0
            ? "empty"
            : "ready";

  return (
    <div className={["tideline-surface tideline-type min-w-0", className].filter(Boolean).join(" ")}>
      <DetailsCard
        title={title}
        action={action}
        status={cardStatus}
        loadingMessage="Loading documents…"
        emptyMessage="No documents yet."
      >
        {before ? (
          <div className="space-y-4">
            {before}
            <div className="border-t border-tideline-line pt-4 space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-tideline-muted">
                Authorized files
              </h3>
              {listContent}
            </div>
          </div>
        ) : (
          listContent
        )}
      </DetailsCard>
    </div>
  );
}
