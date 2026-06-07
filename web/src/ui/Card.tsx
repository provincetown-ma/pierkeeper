import type { ReactNode } from "react";

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={`rounded-xl border bg-white ${className ?? ""}`}>{children}</div>;
}
