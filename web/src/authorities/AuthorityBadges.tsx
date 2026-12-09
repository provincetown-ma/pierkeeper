import { StateGlyph } from "../tideline/StateGlyph";
import { researchStatusBadge, type AuthorityResearchStatus } from "./factFormat";

/** Shared Tideline classes for Console Authorities pages and sub-components. */
export const AUTHORITY_SURFACE_CLASS = "tideline-surface tideline-type min-h-full";
export const AUTHORITY_CARD_CLASS = "rounded-xl border border-tideline-line bg-tideline-paper";
export const AUTHORITY_PRIMARY_BUTTON_CLASS =
  "bg-tideline-magenta! hover:bg-tideline-magenta-hover! text-white border border-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-60";
export const AUTHORITY_SECONDARY_BUTTON_CLASS =
  "border-tideline-line! bg-tideline-paper! text-tideline-abyss! hover:bg-tideline-fog! focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50";
export const AUTHORITY_SELECT_CLASS =
  "h-10 rounded-lg border border-tideline-line bg-tideline-paper px-3 text-sm text-tideline-abyss outline-hidden focus:ring-2 focus:ring-tideline-slate";
export const AUTHORITY_INPUT_CLASS =
  "rounded-lg border border-tideline-line bg-tideline-paper text-tideline-abyss outline-hidden focus:ring-2 focus-visible:outline-hidden focus:ring-tideline-slate";
export const AUTHORITY_LINK_CLASS =
  "font-medium text-tideline-abyss underline-offset-2 hover:text-tideline-magenta hover:underline";

const PILL_BASE =
  "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";

export function AuthorityActiveBadge({ active }: { active: boolean }) {
  return (
    <span
      className={`${PILL_BASE} border border-tideline-line ${
        active ? "bg-tideline-shoal/55 text-tideline-abyss" : "bg-tideline-fog text-tideline-slate"
      }`}
    >
      <StateGlyph
        state={active ? "held" : "open"}
        label={active ? "Active" : "Not active"}
        size="sm"
        className={active ? "text-tideline-abyss!" : undefined}
      />
    </span>
  );
}

export function ResearchStatusBadge({
  status,
  needsReviewCount = 0,
}: {
  status?: AuthorityResearchStatus | null;
  needsReviewCount?: number;
}) {
  const badge = researchStatusBadge(status, needsReviewCount);
  const overrideInk =
    badge.glyphState === "held" || badge.glyphState === "in_grace"
      ? "text-tideline-abyss!"
      : undefined;
  return (
    <span className={`${PILL_BASE} ${badge.className}`}>
      <StateGlyph
        state={badge.glyphState}
        label={badge.label}
        size="sm"
        className={overrideInk}
      />
    </span>
  );
}

export function HiddenTownBadge() {
  return (
    <span className={`${PILL_BASE} border border-tideline-line bg-tideline-fog text-tideline-slate`}>
      <StateGlyph state="in_grace" label="Hidden" size="sm" />
    </span>
  );
}

export function TierBadge({ label }: { label: string }) {
  return (
    <span
      className={`${PILL_BASE} tideline-tabular border border-tideline-line bg-tideline-paper text-tideline-slate`}
    >
      {label}
    </span>
  );
}

export function CoastalBadge() {
  return (
    <span
      className={`${PILL_BASE} border border-tideline-line bg-tideline-shoal/50 text-tideline-abyss`}
    >
      Coastal
    </span>
  );
}

export function PendingLogoBadge({ label = "Proposed logo pending review" }: { label?: string }) {
  return (
    <span className={`${PILL_BASE} border border-tideline-magenta/45 bg-tideline-paper text-tideline-magenta`}>
      <StateGlyph state="offered" label={label} size="sm" />
    </span>
  );
}

export function SourceChangedBadge() {
  return (
    <span className={`${PILL_BASE} border border-tideline-magenta/45 bg-tideline-paper text-tideline-magenta`}>
      <StateGlyph state="lapses_soon" label="Source changed" size="sm" />
    </span>
  );
}

export function ResearchQueuedBadge() {
  return (
    <span className={`${PILL_BASE} border border-tideline-line bg-tideline-shoal/45 text-tideline-abyss`}>
      <StateGlyph state="in_grace" label="Research again" size="sm" className="text-tideline-abyss!" />
    </span>
  );
}

export function SourceHttpStatusBadge({
  status,
  lastError,
}: {
  status?: number | null;
  lastError?: string | null;
}) {
  const statusOk = status !== undefined && status !== null && status >= 200 && status < 400;
  const isError = Boolean(lastError) || (status ?? 0) >= 400;
  const label =
    status !== undefined && status !== null
      ? String(status)
      : lastError
        ? "Error"
        : "Pending";
  const tone = statusOk
    ? "border-tideline-line bg-tideline-shoal/50 text-tideline-abyss"
    : isError
      ? "border-tideline-magenta/45 bg-tideline-paper text-tideline-magenta"
      : "border-tideline-line bg-tideline-fog text-tideline-slate";
  const glyphState = statusOk ? "held" : isError ? "lapses_soon" : "open";
  return (
    <span className={`${PILL_BASE} tideline-tabular border ${tone}`}>
      <StateGlyph
        state={glyphState}
        label={label}
        size="sm"
        className={statusOk ? "text-tideline-abyss!" : undefined}
      />
    </span>
  );
}
