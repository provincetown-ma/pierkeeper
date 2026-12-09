import { Link } from "react-router";
import type { ReactNode } from "react";
import { useBrand } from "../auth/ui";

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
  const brand = useBrand();
  return (
    <main className="p-6">
      <div className={`${maxWidth} mx-auto`}>
        {backLink && (
          <Link to={backLink.to} className="text-sm text-slate-400 hover:text-slate-600">
            ← {backLink.label}
          </Link>
        )}
        {actions ? (
          <div className="mt-2 mb-1 flex flex-wrap items-start justify-between gap-3">
            <h1 className="text-2xl font-bold" style={{ color: brand }}>{title}</h1>
            <div className="max-w-full shrink-0">{actions}</div>
          </div>
        ) : (
          <h1 className="text-2xl font-bold mt-2 mb-1" style={{ color: brand }}>{title}</h1>
        )}
        {subtitle && <p className="text-sm text-slate-500 mb-6">{subtitle}</p>}
        {children}
      </div>
    </main>
  );
}
