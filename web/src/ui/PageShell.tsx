import { Link } from "react-router";
import type { ReactNode } from "react";

export function PageShell({ title, subtitle, backLink, maxWidth = "max-w-2xl", actions, children }: {
  title: string;
  /** A small control at the top right, beside the title, such as a status indicator. */
  actions?: ReactNode;
  subtitle?: string;
  backLink?: { to: string; label: string };
  /** Tailwind max-width for the content column (default max-w-2xl; e.g. max-w-3xl for wide forms). */
  maxWidth?: string;
  children: ReactNode;
}) {
  return (
    <main className="tideline-type p-4 sm:p-6">
      <div className={`${maxWidth} mx-auto`}>
        {backLink && (
          <Link to={backLink.to} className="text-sm font-medium text-tideline-slate hover:text-tideline-abyss hover:underline">
            ← {backLink.label}
          </Link>
        )}
        {actions ? (
          <div className="mt-2 mb-1 flex flex-wrap items-start justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-tideline-abyss">{title}</h1>
            <div className="max-w-full shrink-0">{actions}</div>
          </div>
        ) : (
          <h1 className="mt-2 mb-1 text-2xl font-semibold tracking-tight text-tideline-abyss">{title}</h1>
        )}
        {subtitle && <p className="mb-6 text-sm text-tideline-slate">{subtitle}</p>}
        {children}
      </div>
    </main>
  );
}
