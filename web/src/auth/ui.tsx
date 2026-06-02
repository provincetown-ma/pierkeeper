import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTenant } from "../tenant/TenantThemeProvider";

export function useBrand(): string {
  const t = useTenant();
  return t?.theme.primaryColor ?? "#0f172a";
}

export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  const brand = useBrand();
  return (
    <main className="min-h-screen grid place-items-center bg-slate-50 p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-8">
        <Link to="/" className="text-xs text-slate-400 hover:text-slate-600">
          ← Harbor Master
        </Link>
        <h1 className="text-2xl font-bold mt-2 mb-6" style={{ color: brand }}>
          {title}
        </h1>
        {children}
      </div>
    </main>
  );
}

export function Field({ label, ...props }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block mb-4">
      <span className="block text-sm font-medium text-slate-700 mb-1">{label}</span>
      <input
        {...props}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:ring-2 focus:ring-slate-400"
      />
    </label>
  );
}

export function PrimaryButton({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const brand = useBrand();
  return (
    <button
      {...props}
      className="w-full rounded-lg px-3 py-2 text-white font-medium disabled:opacity-60"
      style={{ background: brand }}
    >
      {children}
    </button>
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
