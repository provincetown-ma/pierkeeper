import type { ReactNode } from "react";

// FormStep is one numbered step of a one-page form (the issue and apply forms).
export function FormStep({ n, title, children, compact = false }: { n: number; title: string; children: ReactNode; compact?: boolean }) {
  return (
    <section className={compact ? "space-y-2" : "rounded-xl border bg-white p-5 shadow-sm"} aria-labelledby={`form-step-${n}`}>
      <h2 id={`form-step-${n}`} className={`${compact ? "mb-1" : "mb-3"} flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-500`}>
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-[11px] text-white">{n}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}
