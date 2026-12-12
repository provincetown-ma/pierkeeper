import { useId, type ReactNode } from "react";
import { Link } from "react-router";

export interface DetailsLayoutProps {
  /** Optional sticky phone summary header rendered at the top of the main surface. */
  stickyHeader?: ReactNode;
  /** Back link to the record index or account list. */
  backLink?: { to: string; label: string };
  /** Optional page-level actions aligned with the back link. */
  actions?: ReactNode;
  /** Persistent state banner stack placed above FactsBox. */
  banner?: ReactNode;
  /** Full-width FactsBox header placed above the two-column body. */
  factsBox: ReactNode;
  /** Left column (one-third width at 1440 px, stacked first at 390 px). */
  left?: ReactNode;
  /** Right column (two-thirds width at 1440 px, stacked second at 390 px). */
  right?: ReactNode;
  /** Optional extra content below the two-column layout. */
  children?: ReactNode;
  /** Tailwind max-width utility (default max-w-7xl). */
  maxWidth?: string;
  className?: string;
}

/**
 * Shared Tideline layout for Vessel and Mooring Details pages without Arrange boxes.
 */
export function DetailsLayout({
  stickyHeader,
  backLink,
  actions,
  banner,
  factsBox,
  left,
  right,
  children,
  maxWidth = "max-w-7xl",
  className,
}: DetailsLayoutProps) {
  return (
    <main
      className={[
        "tideline-surface tideline-type min-h-full p-4 sm:p-6",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {stickyHeader}
      <div className={`${maxWidth} mx-auto space-y-5`}>
        {(backLink || actions) && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            {backLink ? (
              <nav aria-label="Breadcrumb">
                <Link
                  to={backLink.to}
                  className="inline-flex min-h-10 items-center rounded-xs text-sm font-medium text-tideline-slate transition-colors hover:text-tideline-abyss hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none"
                >
                  {`← ${backLink.label}`}
                </Link>
              </nav>
            ) : (
              <span />
            )}
            {actions && (
              <div className="flex flex-wrap items-center gap-2">{actions}</div>
            )}
          </div>
        )}

        {banner}

        <div className="w-full min-w-0" data-details-header="facts">
          {factsBox}
        </div>

        {(left || right) && (
          <div
            data-details-grid="two-column"
            className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
          >
            <div data-details-column="left" className="min-w-0 space-y-6">
              {left}
            </div>
            <div data-details-column="right" className="min-w-0 space-y-6">
              {right}
            </div>
          </div>
        )}

        {children}
      </div>
    </main>
  );
}

export interface DetailsCardProps {
  /** Optional explicit heading id; defaults to a generated id. */
  headingId?: string;
  title: string;
  /** Optional inline action or link on the right of the card heading. */
  action?: ReactNode;
  status?: "ready" | "loading" | "empty" | "error";
  loadingMessage?: string;
  emptyMessage?: string;
  errorMessage?: string;
  retryLabel?: string;
  onRetry?: () => void;
  children?: ReactNode;
  className?: string;
}

/**
 * Shared Tideline section card used inside DetailsLayout columns for Vessel and Mooring records.
 */
export function DetailsCard({
  headingId,
  title,
  action,
  status = "ready",
  loadingMessage = "Loading…",
  emptyMessage = "No records yet.",
  errorMessage = "Could not load details.",
  retryLabel = "Retry",
  onRetry,
  children,
  className,
}: DetailsCardProps) {
  const generatedId = useId();
  const id = headingId ?? generatedId;

  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id={id}
          className="text-base font-semibold tracking-tight text-tideline-abyss"
        >
          {title}
        </h2>
        {action}
      </div>

      <div
        className={[
          "rounded-xl border border-tideline-line bg-tideline-paper p-4",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {status === "loading" ? (
          <p role="status" className="text-sm text-tideline-slate">
            {loadingMessage}
          </p>
        ) : status === "error" ? (
          <div role="alert" className="space-y-2.5">
            <p className="text-sm text-tideline-abyss">{errorMessage}</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex min-h-10 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3 py-1.5 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none"
              >
                {retryLabel}
              </button>
            )}
          </div>
        ) : status === "empty" ? (
          <p className="text-sm text-tideline-slate">{emptyMessage}</p>
        ) : (
          children
        )}
      </div>
    </section>
  );
}
