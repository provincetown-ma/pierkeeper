import type { ReactElement } from "react";
import { TIDELINE_COLORS } from "./tokens";

/**
 * Six core Tideline record states from docs/designs/tideline/canvas/Language.dc.html.
 */
export type TidelineState =
  | "held"
  | "open"
  | "asked_for"
  | "offered"
  | "in_grace"
  | "lapses_soon";

/**
 * Distinct SVG glyph shape name for each Tideline state.
 */
export type TidelineGlyphShape =
  | "dot"
  | "open-ring"
  | "halo-dot"
  | "thick-ring"
  | "half-dot"
  | "ringed-dot";

/**
 * Display metadata for one Tideline state.
 */
export interface TidelineStateSpec {
  readonly state: TidelineState;
  readonly label: string;
  readonly shape: TidelineGlyphShape;
  readonly needsAction: boolean;
}

/**
 * Canonical definitions for the six Tideline states.
 * Chart magenta marks only the states that need a person to act.
 */
export const TIDELINE_STATES: Readonly<Record<TidelineState, TidelineStateSpec>> = {
  held: {
    state: "held",
    label: "Held",
    shape: "dot",
    needsAction: false,
  },
  open: {
    state: "open",
    label: "Open",
    shape: "open-ring",
    needsAction: false,
  },
  asked_for: {
    state: "asked_for",
    label: "Asked for",
    shape: "halo-dot",
    needsAction: true,
  },
  offered: {
    state: "offered",
    label: "Offered",
    shape: "thick-ring",
    needsAction: true,
  },
  in_grace: {
    state: "in_grace",
    label: "In grace",
    shape: "half-dot",
    needsAction: false,
  },
  lapses_soon: {
    state: "lapses_soon",
    label: "Lapses soon",
    shape: "ringed-dot",
    needsAction: true,
  },
};

const DOMAIN_STATUS_MAP: Readonly<Record<string, TidelineState>> = {
  held: "held",
  assigned: "held",
  granted: "held",
  active: "held",
  placed: "held",
  accepted: "held",
  open: "open",
  available: "open",
  waitlisted: "open",
  asked_for: "asked_for",
  submitted: "asked_for",
  pending: "asked_for",
  under_review: "asked_for",
  requested: "asked_for",
  awaiting_applicant: "asked_for",
  offered: "offered",
  proposed: "offered",
  in_grace: "in_grace",
  grace: "in_grace",
  lapsing: "in_grace",
  lapses_soon: "lapses_soon",
  expiring: "lapses_soon",
  due: "lapses_soon",
};

/**
 * Map a domain status string to a TidelineState, or return null when no state matches.
 */
export function stateForDomainStatus(status: string): TidelineState | null {
  const normalized = status.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!normalized || !Object.hasOwn(DOMAIN_STATUS_MAP, normalized)) {
    return null;
  }
  return DOMAIN_STATUS_MAP[normalized];
}

const GLYPH_RENDERERS: Readonly<Record<TidelineState, () => ReactElement>> = {
  held: () => (
    <circle cx={10} cy={10} r={6} fill={TIDELINE_COLORS.abyss} />
  ),
  open: () => (
    <circle
      cx={10}
      cy={10}
      r={5.2}
      fill={TIDELINE_COLORS.paper}
      stroke={TIDELINE_COLORS.abyss}
      strokeWidth={1.6}
    />
  ),
  asked_for: () => (
    <>
      <circle
        cx={10}
        cy={10}
        r={10}
        fill={TIDELINE_COLORS.magenta}
        fillOpacity={0.18}
      />
      <circle cx={10} cy={10} r={6} fill={TIDELINE_COLORS.magenta} />
    </>
  ),
  offered: () => (
    <circle
      cx={10}
      cy={10}
      r={4.8}
      fill={TIDELINE_COLORS.paper}
      stroke={TIDELINE_COLORS.magenta}
      strokeWidth={2.4}
    />
  ),
  in_grace: () => (
    <>
      <circle cx={10} cy={10} r={5.2} fill={TIDELINE_COLORS.paper} />
      <path
        d="M 10 4.8 A 5.2 5.2 0 0 0 10 15.2 Z"
        fill={TIDELINE_COLORS.abyss}
      />
      <circle
        cx={10}
        cy={10}
        r={5.2}
        fill="none"
        stroke={TIDELINE_COLORS.abyss}
        strokeWidth={1.6}
      />
    </>
  ),
  lapses_soon: () => (
    <>
      <circle
        cx={10}
        cy={10}
        r={8.8}
        fill={TIDELINE_COLORS.fog}
        stroke={TIDELINE_COLORS.magenta}
        strokeWidth={1.6}
      />
      <circle cx={10} cy={10} r={6} fill={TIDELINE_COLORS.abyss} />
    </>
  ),
};

const SIZE_STYLES = {
  sm: { px: 14, wrapper: "gap-1.5 text-xs", text: "leading-4" },
  md: { px: 20, wrapper: "gap-2 text-[13.5px]", text: "leading-[1.45]" },
} as const;

export interface StateGlyphProps {
  state: TidelineState;
  label?: string;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Render one Tideline state glyph beside its visible state word.
 */
export function StateGlyph({
  state,
  label,
  size = "md",
  className,
}: StateGlyphProps) {
  const spec = TIDELINE_STATES[state];
  const sizeStyle = SIZE_STYLES[size];
  const visibleLabel = label && label.trim().length > 0 ? label : spec.label;
  const toneClass = spec.needsAction
    ? "text-tideline-magenta font-medium"
    : "text-tideline-slate";

  return (
    <span
      className={[
        "inline-flex items-center whitespace-nowrap",
        sizeStyle.wrapper,
        toneClass,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 20 20"
        width={sizeStyle.px}
        height={sizeStyle.px}
        className="shrink-0"
        data-state={state}
        data-shape={spec.shape}
      >
        {GLYPH_RENDERERS[state]()}
      </svg>
      <span className={sizeStyle.text}>{visibleLabel}</span>
    </span>
  );
}
