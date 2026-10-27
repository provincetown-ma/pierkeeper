import type { ButtonHTMLAttributes, Ref } from "react";
import { useBrand } from "../auth/ui";

export function Button({ variant = "primary", size = "md", className, children, ...props }: {
  variant?: "primary" | "secondary";
  size?: "sm" | "md";
  ref?: Ref<HTMLButtonElement>;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const brand = useBrand();
  // `size` owns the padding so callers don't fight the base `px-4 py-2` (conflicting
  // Tailwind padding utilities don't reliably override via className). `sm` suits dense
  // panels like the harbor admin sidebar; text size still comes from className/context.
  const pad = size === "sm" ? "px-2.5 py-1" : "px-4 py-2";
  if (variant === "secondary") {
    return (
      <button {...props} className={`rounded-lg border ${pad} text-slate-500 ${className ?? ""}`}>
        {children}
      </button>
    );
  }
  return (
    <button
      {...props}
      className={`rounded-lg ${pad} text-white font-medium ${className ?? ""}`}
      style={{ background: brand }}
    >
      {children}
    </button>
  );
}
