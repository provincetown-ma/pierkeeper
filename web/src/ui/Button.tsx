import type { ButtonHTMLAttributes } from "react";
import { useBrand } from "../auth/ui";

export function Button({ variant = "primary", className, children, ...props }: {
  variant?: "primary" | "secondary";
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const brand = useBrand();
  if (variant === "secondary") {
    return (
      <button {...props} className={`rounded-lg border px-4 py-2 text-slate-500 ${className ?? ""}`}>
        {children}
      </button>
    );
  }
  return (
    <button
      {...props}
      className={`rounded-lg px-4 py-2 text-white font-medium ${className ?? ""}`}
      style={{ background: brand }}
    >
      {children}
    </button>
  );
}
