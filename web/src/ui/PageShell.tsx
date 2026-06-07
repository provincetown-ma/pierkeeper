import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { useBrand } from "../auth/ui";

export function PageShell({ title, subtitle, backLink, maxWidth = "max-w-2xl", children }: {
  title: string;
  subtitle?: string;
  backLink?: { to: string; label: string };
  /** Tailwind max-width for the content column (default max-w-2xl; e.g. max-w-3xl for wide forms). */
  maxWidth?: string;
  children: ReactNode;
}) {
  const brand = useBrand();
  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className={`${maxWidth} mx-auto`}>
        {backLink && (
          <Link to={backLink.to} className="text-sm text-slate-400 hover:text-slate-600">
            ← {backLink.label}
          </Link>
        )}
        <h1 className="text-2xl font-bold mt-2 mb-1" style={{ color: brand }}>{title}</h1>
        {subtitle && <p className="text-sm text-slate-500 mb-6">{subtitle}</p>}
        {children}
      </div>
    </main>
  );
}
