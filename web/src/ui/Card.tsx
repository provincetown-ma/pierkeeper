import type { CSSProperties, ReactNode } from "react";

export function Card({ className, style, children }: { className?: string; style?: CSSProperties; children: ReactNode }) {
  return <div className={`rounded-xl border border-tideline-line bg-tideline-paper ${className ?? ""}`} style={style}>{children}</div>;
}
