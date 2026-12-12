import { useRef, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { apiPath } from "../lib/appBase";
import { FieldError, useFormErrors } from "../lib/formErrors";
import { postForm } from "../lib/postForm";
import { Button } from "../ui/Button";
import {
  AUTHORITY_CARD_CLASS,
  AUTHORITY_PRIMARY_BUTTON_CLASS,
  AUTHORITY_SECONDARY_BUTTON_CLASS,
  PendingLogoBadge,
} from "./AuthorityBadges";
import { safeHttpUrl } from "./factFormat";

export type AuthorityLogo = components["schemas"]["AuthorityLogo"];
export type AuthorityLogoState = components["schemas"]["AuthorityLogoState"];

const LOGO_ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg";
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatContentType(ct: string): string {
  switch (ct) {
    case "image/png":
      return "PNG";
    case "image/jpeg":
      return "JPEG";
    case "image/webp":
      return "WebP";
    case "image/svg+xml":
      return "SVG";
    default:
      return ct;
  }
}

export function AuthorityLogoCard({
  slug,
  authorityName,
  townGeoid,
  logoState,
  legacyLogoUrl,
  onLogoChange,
}: {
  slug: string;
  authorityName: string;
  townGeoid?: string | null;
  logoState?: AuthorityLogoState | null;
  legacyLogoUrl?: string | null;
  onLogoChange: (next: AuthorityLogoState) => void;
}) {
  const flash = useFlash();
  const fe = useFormErrors();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [busyAction, setBusyAction] = useState<"approve" | "reject" | "remove" | null>(null);

  const approved = logoState?.approved ?? null;
  const proposed = logoState?.proposed ?? null;
  const approvedSrc = approved?.url ?? legacyLogoUrl ?? null;

  async function handleFileSelected(file: File | null) {
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (!file) return;
    fe.clearField("file");
    if (file.size === 0) {
      fe.setFieldError("file", "Choose a logo file. The file is empty.");
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      fe.setFieldError("file", "Logo file must be 2 MB or smaller.");
      return;
    }

    const fd = new FormData();
    fd.append("file", file, file.name);
    setUploading(true);
    try {
      const res = await postForm(apiPath(`/admin/authorities/${encodeURIComponent(slug)}/logo`), fd);
      if (!res.ok) {
        const msg = res.status === 413 ? "Logo file must be 2 MB or smaller." : res.message;
        fe.setFieldError("file", msg);
        return;
      }
      flash.success("Authority logo uploaded.");
      onLogoChange((res.body as AuthorityLogoState) ?? {});
    } finally {
      setUploading(false);
    }
  }

  async function handleDecision(decision: "approve" | "reject") {
    fe.clearField("file");
    setBusyAction(decision);
    try {
      await apiCall(
        () =>
          api.POST("/admin/authorities/{slug}/logo/decision", {
            params: { path: { slug } },
            body: { decision },
          }),
        {
          flash,
          success: decision === "approve" ? "Logo approved." : "Proposed logo rejected.",
          onSuccess: (next) => {
            onLogoChange(next ?? {});
          },
        },
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRemove() {
    fe.clearField("file");
    setBusyAction("remove");
    try {
      await apiCall(
        () =>
          api.DELETE("/admin/authorities/{slug}/logo", {
            params: { path: { slug } },
          }),
        {
          flash,
          success: "Logo removed.",
          onSuccess: (next) => {
            onLogoChange(next ?? {});
          },
        },
      );
    } finally {
      setBusyAction(null);
    }
  }

  const proposedSourceHref = safeHttpUrl(proposed?.sourceUrl);
  const approvedSourceHref = safeHttpUrl(approved?.sourceUrl);
  const busy = uploading || busyAction !== null;

  return (
    <section aria-label="Authority Logo" className={`space-y-4 p-5 ${AUTHORITY_CARD_CLASS}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-tideline-abyss">Authority Logo</h3>
        {proposed && <PendingLogoBadge />}
      </div>

      {!townGeoid ? (
        <p className="text-sm text-tideline-muted">
          Link this Authority to a town to upload or manage its logo.
        </p>
      ) : (
        <div className="space-y-4">
          {/* Current approved logo */}
          {approvedSrc ? (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-tideline-line bg-tideline-deep p-3">
              <div className="flex items-center gap-3">
                <img
                  src={approvedSrc}
                  alt={`${authorityName} approved logo`}
                  className="h-16 max-w-44 rounded border border-tideline-line bg-tideline-paper object-contain p-1.5"
                />
                <div className="space-y-0.5 text-xs text-tideline-slate">
                  <div className="font-medium text-tideline-abyss">Approved logo</div>
                  {approved && (
                    <div className="tideline-tabular">
                      {formatContentType(approved.contentType)}
                      {approved.width && approved.height
                        ? ` · ${approved.width}×${approved.height}`
                        : ""}
                      {` · ${formatBytes(approved.byteSize)}`}
                    </div>
                  )}
                  {approvedSourceHref && (
                    <div>
                      <a
                        href={approvedSourceHref}
                        target="_blank"
                        rel="noreferrer"
                        className="text-tideline-abyss underline hover:text-tideline-magenta"
                      >
                        Source ↗
                      </a>
                    </div>
                  )}
                </div>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                className={AUTHORITY_SECONDARY_BUTTON_CLASS}
                onClick={() => void handleRemove()}
              >
                {busyAction === "remove" ? "Removing…" : "Remove logo"}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-tideline-muted">No approved logo yet.</p>
          )}

          {/* Pending proposed logo */}
          {proposed && (
            <div
              aria-label="Proposed logo"
              className="space-y-3 rounded-lg border border-tideline-magenta/40 bg-tideline-paper p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <img
                    src={proposed.previewUrl}
                    alt={`${authorityName} proposed logo`}
                    className="h-16 max-w-44 rounded border border-tideline-magenta/30 bg-tideline-deep object-contain p-1.5"
                  />
                  <div className="space-y-0.5 text-xs text-tideline-slate">
                    <div className="font-medium text-tideline-abyss">Proposed logo</div>
                    <div className="tideline-tabular">
                      {formatContentType(proposed.contentType)}
                      {proposed.width && proposed.height
                        ? ` · ${proposed.width}×${proposed.height}`
                        : ""}
                      {` · ${formatBytes(proposed.byteSize)}`}
                    </div>
                    {proposed.proposerName && (
                      <div>Proposed by {proposed.proposerName}</div>
                    )}
                    {proposedSourceHref && (
                      <div>
                        <a
                          href={proposedSourceHref}
                          target="_blank"
                          rel="noreferrer"
                          className="text-tideline-abyss underline hover:text-tideline-magenta"
                        >
                          Source ↗
                        </a>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    className={AUTHORITY_PRIMARY_BUTTON_CLASS}
                    onClick={() => void handleDecision("approve")}
                  >
                    {busyAction === "approve" ? "Approving…" : "Approve"}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    className={AUTHORITY_SECONDARY_BUTTON_CLASS}
                    onClick={() => void handleDecision("reject")}
                  >
                    {busyAction === "reject" ? "Rejecting…" : "Reject"}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* Direct super-admin upload / replace */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept={LOGO_ACCEPT}
                aria-label="Upload Authority logo"
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => void handleFileSelected(e.target.files?.[0] ?? null)}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                className={AUTHORITY_SECONDARY_BUTTON_CLASS}
                onClick={() => fileInputRef.current?.click()}
              >
                {uploading
                  ? "Uploading…"
                  : approvedSrc
                    ? "Replace logo"
                    : "Upload logo"}
              </Button>
              <span className="text-xs text-tideline-muted">
                PNG, JPEG, WebP, or SVG, up to 2 MB.
              </span>
            </div>
            <FieldError msg={fe.errors.file} />
          </div>
        </div>
      )}
    </section>
  );
}
