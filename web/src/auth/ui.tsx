import type { ReactNode } from "react";
import { useTenant } from "../tenant/TenantThemeProvider";

export function useBrand(): string {
  const t = useTenant();
  return t?.theme.primaryColor ?? "#0f172a";
}

export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  const brand = useBrand();
  return (
    <main className="grid place-items-center px-4 py-12">
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-8">
        <h1 className="text-2xl font-bold mb-6" style={{ color: brand }}>
          {title}
        </h1>
        {children}
      </div>
    </main>
  );
}

export function Notice({ kind = "info", children }: { kind?: "info" | "error" | "success"; children: ReactNode }) {
  const cls =
    kind === "error"
      ? "bg-red-50 text-red-700"
      : kind === "success"
        ? "bg-green-50 text-green-700"
        : "bg-slate-100 text-slate-600";
  return <div className={`rounded-lg px-3 py-2 text-sm mb-4 ${cls}`}>{children}</div>;
}
