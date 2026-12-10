import type { ReactNode } from "react";
import { Link } from "react-router";
import { StateGlyph, type TidelineState } from "./StateGlyph";

export interface FactsBoxFact {
  key: string;
  label: string;
  value: ReactNode;
  mono?: boolean;
  tabular?: boolean;
}

export interface FactsBoxContact {
  key: string;
  label?: string;
  text: string;
  kind: "link" | "email" | "phone" | "text";
  href?: string;
  to?: string;
}

export interface FactsBoxStatusItem {
  key: string;
  state: TidelineState;
  label?: string;
  size?: "sm" | "md";
}

export interface FactsBoxProps {
  /** Accessible landmark name (for example "Vessel overview" or "Mooring overview"). */
  ariaLabel: string;
  /** Top-level header data state. */
  status?: "ready" | "loading" | "empty" | "error";
  /** Record title rendered as the page's primary <h1>. */
  title: string;
  /** Optional subtitle line (for example "Powerboat · 24 ft"). */
  subtitle?: ReactNode;
  /** Optional summary text or description line. */
  summary?: ReactNode;
  /** Photo or avatar slot rendered on the left at wide viewports and at the top on phones. */
  photo?: ReactNode;
  /** Action below the photo (for example "Add photos"). */
  photoAction?: ReactNode;
  /** Verified server key/value facts rendered inside a <dl>. */
  facts?: readonly FactsBoxFact[];
  /** Structured contact links (internal profile route, email, phone, or plain text). */
  contacts?: readonly FactsBoxContact[];
  /** Optional custom contact slot when a domain page needs custom formatting. */
  contactSlot?: ReactNode;
  /** Tideline StateGlyph items. */
  statusGlyphs?: readonly FactsBoxStatusItem[];
  /** Optional custom summary/status slot (for secondary loading or unavailable reads). */
  summarySlot?: ReactNode;
  /** Optional small chart on the right at wide viewports and stacked below on phones. */
  chart?: ReactNode;
  /** Chart-level loading or error state with inline retry. */
  chartStatus?: "ready" | "loading" | "error";
  chartLoadingMessage?: string;
  chartErrorMessage?: string;
  onRetryChart?: () => void;
  /** Header-level state messages and retry action. */
  loadingMessage?: string;
  emptyMessage?: string;
  errorMessage?: string;
  retryLabel?: string;
  onRetry?: () => void;
  /** Optional actions aligned with the title row. */
  headerActions?: ReactNode;
  className?: string;
}

const CONTACT_LINK_CLASS =
  "font-medium text-tideline-abyss underline decoration-tideline-line underline-offset-3 transition-colors hover:text-tideline-magenta-hover hover:decoration-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta rounded-xs motion-reduce:transition-none";

const RETRY_BUTTON_CLASS =
  "inline-flex min-h-10 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3.5 py-2 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none";

function renderContact(contact: FactsBoxContact) {
  if (contact.kind === "link" && contact.to) {
    return (
      <Link to={contact.to} className={CONTACT_LINK_CLASS}>
        {contact.text}
      </Link>
    );
  }
  if (contact.kind === "email") {
    const href = contact.href ?? `mailto:${contact.text}`;
    return (
      <a href={href} className={`${CONTACT_LINK_CLASS} break-all`}>
        {contact.text}
      </a>
    );
  }
  if (contact.kind === "phone") {
    const href = contact.href ?? `tel:${contact.text}`;
    return (
      <a href={href} className={`${CONTACT_LINK_CLASS} tideline-tabular`}>
        {contact.text}
      </a>
    );
  }
  return <span className="text-tideline-slate">{contact.text}</span>;
}

/**
 * Full-width Tideline record fact header shared across Vessel and Mooring Details pages.
 */
export function FactsBox({
  ariaLabel,
  status = "ready",
  title,
  subtitle,
  summary,
  photo,
  photoAction,
  facts,
  contacts,
  contactSlot,
  statusGlyphs,
  summarySlot,
  chart,
  chartStatus = "ready",
  chartLoadingMessage = "Loading chart preview…",
  chartErrorMessage = "Chart preview could not be loaded.",
  onRetryChart,
  loadingMessage = "Loading…",
  emptyMessage = "No record details are available.",
  errorMessage = "Details could not be loaded.",
  retryLabel = "Try again",
  onRetry,
  headerActions,
  className,
}: FactsBoxProps) {
  const baseClass = [
    "min-w-0 w-full rounded-2xl border border-tideline-line bg-tideline-paper p-4 text-tideline-abyss sm:p-5",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  if (status === "loading") {
    return (
      <section aria-label={ariaLabel} aria-busy="true" className={baseClass}>
        <h1 className="text-xl font-semibold tracking-tight text-tideline-abyss sm:text-[22px] sm:leading-tight">
          {title}
        </h1>
        <p role="status" className="mt-2 text-sm text-tideline-slate">
          {loadingMessage}
        </p>
        <div aria-hidden="true" className="mt-4 flex flex-col gap-4 sm:flex-row">
          <div className="h-24 w-24 shrink-0 rounded-xl bg-tideline-fog sm:h-32 sm:w-32" />
          <div className="flex-1 space-y-2.5">
            <div className="h-4 w-48 max-w-full rounded bg-tideline-fog" />
            <div className="h-3.5 w-64 max-w-full rounded bg-tideline-fog" />
            <div className="h-3.5 w-40 max-w-full rounded bg-tideline-fog" />
          </div>
        </div>
      </section>
    );
  }

  if (status === "empty") {
    return (
      <section aria-label={ariaLabel} className={baseClass}>
        <h1 className="text-xl font-semibold tracking-tight text-tideline-abyss sm:text-[22px] sm:leading-tight">
          {title}
        </h1>
        <p className="mt-2 text-sm text-tideline-slate">{emptyMessage}</p>
      </section>
    );
  }

  if (status === "error") {
    return (
      <section aria-label={ariaLabel} className={baseClass}>
        <h1 className="text-xl font-semibold tracking-tight text-tideline-abyss sm:text-[22px] sm:leading-tight">
          {title}
        </h1>
        <div role="alert" className="mt-3 space-y-3">
          <p className="text-sm text-tideline-abyss">{errorMessage}</p>
          {onRetry && (
            <button type="button" onClick={onRetry} className={RETRY_BUTTON_CLASS}>
              {retryLabel}
            </button>
          )}
        </div>
      </section>
    );
  }

  const hasChartArea =
    Boolean(chart) || chartStatus === "loading" || chartStatus === "error";

  return (
    <header
      aria-label={ariaLabel}
      className={[
        baseClass,
        "grid gap-5",
        hasChartArea ? "xl:grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-1",
      ].join(" ")}
    >
      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:gap-5">
        {(photo || photoAction) && (
          <div className="flex w-40 shrink-0 flex-col items-stretch gap-3">
            {photo}
            {photoAction}
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-2.5 wrap-anywhere">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-tideline-abyss sm:text-[22px] sm:leading-tight wrap-anywhere">
              {title}
            </h1>
            {headerActions && (
              <div className="flex flex-wrap items-center gap-2">{headerActions}</div>
            )}
          </div>

          {subtitle && (
            <div className="text-sm text-tideline-slate">{subtitle}</div>
          )}

          {summary && (
            <div className="text-sm font-medium text-tideline-abyss">{summary}</div>
          )}

          {facts && facts.length > 0 && (
            <dl className="space-y-1 text-sm">
              {facts.map((fact) => (
                <div key={fact.key}>
                  <dt className="inline text-tideline-muted">{fact.label} </dt>
                  <dd
                    className={[
                      "inline font-medium text-tideline-abyss",
                      fact.mono ? "tideline-mono" : "",
                      fact.tabular ? "tideline-tabular" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {fact.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {contacts && contacts.length > 0 && (
            <ul className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
              {contacts.map((contact) => (
                <li key={contact.key} className="min-w-0 wrap-anywhere">
                  {contact.label && (
                    <span className="text-tideline-slate">{contact.label}: </span>
                  )}
                  {renderContact(contact)}
                </li>
              ))}
            </ul>
          )}

          {contactSlot}

          {statusGlyphs && statusGlyphs.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-0.5">
              {statusGlyphs.map((item) => (
                <StateGlyph
                  key={item.key}
                  state={item.state}
                  label={item.label}
                  size={item.size ?? "sm"}
                />
              ))}
            </div>
          )}

          {summarySlot}
        </div>
      </div>

      {hasChartArea && (
        <div data-facts-chart="true" className="w-full min-w-0 xl:w-60">
          {chartStatus === "loading" ? (
            <div
              role="status"
              className="rounded-xl border border-tideline-line bg-tideline-deep p-4 text-xs text-tideline-slate"
            >
              {chartLoadingMessage}
            </div>
          ) : chartStatus === "error" ? (
            <div
              role="alert"
              className="space-y-2 rounded-xl border border-tideline-line bg-tideline-deep p-4 text-xs text-tideline-abyss"
            >
              <p>{chartErrorMessage}</p>
              {onRetryChart && (
                <button
                  type="button"
                  onClick={onRetryChart}
                  className={RETRY_BUTTON_CLASS}
                >
                  Retry chart
                </button>
              )}
            </div>
          ) : (
            chart
          )}
        </div>
      )}
    </header>
  );
}
